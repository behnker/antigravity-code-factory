import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readImageInfo } from "./image-headers.mjs";

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4); // CRC not verified by spec
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function makePng(width, height, extraChunks = []) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([sig, pngChunk("IHDR", ihdr), ...extraChunks, pngChunk("IEND", Buffer.alloc(0))]);
}

function jpegSeg(marker, payload) {
  const header = Buffer.alloc(4);
  header[0] = 0xff;
  header[1] = marker;
  header.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([header, payload]);
}

function makeJpeg(width, height, { sofMarker = 0xc0, extraSegments = [], terminator = [0xff, 0xd9] } = {}) {
  const soi = Buffer.from([0xff, 0xd8]);
  const sofPayload = Buffer.alloc(6);
  sofPayload[0] = 8;
  sofPayload.writeUInt16BE(height, 1);
  sofPayload.writeUInt16BE(width, 3);
  sofPayload[5] = 3;
  return Buffer.concat([soi, ...extraSegments, jpegSeg(sofMarker, sofPayload), Buffer.from(terminator)]);
}

function riffChunk(fourCC, data) {
  const id = Buffer.from(fourCC, "ascii");
  const len = Buffer.alloc(4);
  len.writeUInt32LE(data.length, 0);
  const pad = data.length & 1 ? Buffer.from([0x00]) : Buffer.alloc(0);
  return Buffer.concat([id, len, data, pad]);
}

function wrapWebp(chunks) {
  const body = Buffer.concat([Buffer.from("WEBP", "ascii"), ...chunks]);
  const header = Buffer.alloc(8);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(body.length, 4);
  return Buffer.concat([header, body]);
}

function makeWebpVp8(width, height, extraChunks = []) {
  const vp8 = Buffer.alloc(10);
  vp8[3] = 0x9d;
  vp8[4] = 0x01;
  vp8[5] = 0x2a;
  vp8.writeUInt16LE(width & 0x3fff, 6);
  vp8.writeUInt16LE(height & 0x3fff, 8);
  return wrapWebp([riffChunk("VP8 ", vp8), ...extraChunks]);
}

function makeWebpVp8l(width, height, extraChunks = []) {
  const vp8l = Buffer.alloc(5);
  vp8l[0] = 0x2f;
  const packed = ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14);
  vp8l.writeUInt32LE(packed >>> 0, 1);
  return wrapWebp([riffChunk("VP8L", vp8l), ...extraChunks]);
}

function makeWebpVp8x(width, height, extraChunks = []) {
  const vp8x = Buffer.alloc(10);
  const w = width - 1;
  const h = height - 1;
  vp8x[4] = w & 0xff;
  vp8x[5] = (w >> 8) & 0xff;
  vp8x[6] = (w >> 16) & 0xff;
  vp8x[7] = h & 0xff;
  vp8x[8] = (h >> 8) & 0xff;
  vp8x[9] = (h >> 16) & 0xff;
  return wrapWebp([riffChunk("VP8X", vp8x), ...extraChunks]);
}

describe("image-headers readImageInfo", () => {
  it("parses PNG dimensions and C2PA/XMP containers with native precedence", () => {
    const plain = readImageInfo(makePng(1376, 768));
    assert.deepEqual(plain, {
      mime: "image/png",
      width: 1376,
      height: 768,
      c2pa: { present: false, container: null },
    });

    const withCabx = readImageInfo(makePng(1024, 1024, [pngChunk("caBX", Buffer.from("jumbf-c2pa"))]));
    assert.deepEqual(withCabx.c2pa, { present: true, container: "png-caBX" });

    const withItxt = readImageInfo(
      makePng(800, 600, [pngChunk("iTXt", Buffer.from('<x:xmpmeta xmlns:c2pa="http://c2pa.org">c2pa:manifest</x:xmpmeta>'))])
    );
    assert.deepEqual(withItxt.c2pa, { present: true, container: "xmp-provenance" });

    const withText = readImageInfo(
      makePng(800, 600, [pngChunk("tEXt", Buffer.from("dcterms:provenance=verified"))])
    );
    assert.deepEqual(withText.c2pa, { present: true, container: "xmp-provenance" });

    const withPlainText = readImageInfo(makePng(800, 600, [pngChunk("tEXt", Buffer.from("Author\0Ralph"))]));
    assert.deepEqual(withPlainText.c2pa, { present: false, container: null });

    const both = readImageInfo(
      makePng(640, 480, [
        pngChunk("iTXt", Buffer.from("c2pa:active")),
        pngChunk("caBX", Buffer.from("payload")),
      ])
    );
    assert.deepEqual(both.c2pa, { present: true, container: "png-caBX" });

    // PNG without explicit IEND reaches natural end of buffer
    const noIend = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      pngChunk("IHDR", (() => {
        const b = Buffer.alloc(13);
        b.writeUInt32BE(120, 0);
        b.writeUInt32BE(90, 4);
        return b;
      })()),
    ]);
    assert.equal(readImageInfo(noIend).width, 120);
  });

  it("parses JPEG SOF0/SOF1/SOF2 dimensions, APP11 JUMBF, APP1 XMP, fill bytes, and standalone markers", () => {
    const sof0 = readImageInfo(makeJpeg(1376, 768));
    assert.deepEqual(sof0, {
      mime: "image/jpeg",
      width: 1376,
      height: 768,
      c2pa: { present: false, container: null },
    });

    const sof1 = readImageInfo(makeJpeg(1024, 512, { sofMarker: 0xc1, terminator: [0xff, 0xda, 0x00, 0x02] }));
    assert.equal(sof1.width, 1024);
    assert.equal(sof1.height, 512);

    const app11C2pa = jpegSeg(0xeb, Buffer.from("JP\x00\x01jumb....C2PA.manifest"));
    const app11Other = jpegSeg(0xeb, Buffer.from("other-app11-data"));
    const app1Xmp = jpegSeg(0xe1, Buffer.from("http://ns.adobe.com/xap/1.0/\0<rdf dcterms:provenance='1'/>"));
    const app1Exif = jpegSeg(0xe1, Buffer.from("Exif\0\0plain"));
    const fillAndStandalone = Buffer.from([0xff, 0xff, 0x01, 0xff, 0xd0]);

    const sof2WithNative = readImageInfo(
      makeJpeg(2048, 1024, {
        sofMarker: 0xc2,
        extraSegments: [fillAndStandalone, app11Other, app1Exif, app1Xmp, app11C2pa],
      })
    );
    assert.deepEqual(sof2WithNative, {
      mime: "image/jpeg",
      width: 2048,
      height: 1024,
      c2pa: { present: true, container: "jpeg-app11-jumbf" },
    });

    const xmpOnly = readImageInfo(makeJpeg(640, 360, { extraSegments: [app1Xmp] }));
    assert.deepEqual(xmpOnly.c2pa, { present: true, container: "xmp-provenance" });

    // JPEG reaching buffer end without EOI/SOS after SOF
    const noTerminator = makeJpeg(320, 240, { terminator: [] });
    assert.equal(readImageInfo(noTerminator).width, 320);
  });

  it("parses WebP VP8, VP8L, VP8X dimensions, odd chunk padding, C2PA, and XMP", () => {
    const vp8 = readImageInfo(makeWebpVp8(1376, 768));
    assert.deepEqual(vp8, {
      mime: "image/webp",
      width: 1376,
      height: 768,
      c2pa: { present: false, container: null },
    });

    const vp8l = readImageInfo(
      makeWebpVp8l(1200, 896, [
        riffChunk("ICCP", Buffer.from("odd")), // odd length tests word alignment padding
        riffChunk("C2PA", Buffer.from("jumbf")),
      ])
    );
    assert.deepEqual(vp8l, {
      mime: "image/webp",
      width: 1200,
      height: 896,
      c2pa: { present: true, container: "webp-c2pa-chunk" },
    });

    const vp8xWithXmp = readImageInfo(
      makeWebpVp8x(2752, 1536, [
        riffChunk("XMP ", Buffer.from("<xmp>c2pa:claim</xmp>")),
        riffChunk("VP8 ", Buffer.alloc(10)), // skipped because VP8X already set width
      ])
    );
    assert.deepEqual(vp8xWithXmp, {
      mime: "image/webp",
      width: 2752,
      height: 1536,
      c2pa: { present: true, container: "xmp-provenance" },
    });

    const vp8xPlainXmp = readImageInfo(
      makeWebpVp8x(512, 512, [
        riffChunk("XMP ", Buffer.from("<xmp>plain</xmp>")),
        riffChunk("VP8L", Buffer.alloc(5)), // skipped because VP8X already set width
      ])
    );
    assert.deepEqual(vp8xPlainXmp.c2pa, { present: false, container: null });
  });

  it("throws UNSUPPORTED_IMAGE_FORMAT on invalid, unknown, corrupt, and truncated inputs", () => {
    const expectUnsupported = (input, label) => {
      assert.throws(
        () => readImageInfo(input),
        (err) => err instanceof Error && err.code === "UNSUPPORTED_IMAGE_FORMAT",
        label
      );
    };

    expectUnsupported("not a buffer", "non-buffer");
    expectUnsupported(Buffer.alloc(4), "too short");
    expectUnsupported(Buffer.from("GIF89a0123456789"), "unknown format");

    // PNG errors
    const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expectUnsupported(Buffer.concat([pngSig, Buffer.alloc(4)]), "PNG missing IHDR");
    expectUnsupported(Buffer.concat([pngSig, pngChunk("IHDR", Buffer.alloc(5))]), "PNG short IHDR");
    expectUnsupported(
      Buffer.concat([pngSig, Buffer.from([0x00, 0x00, 0x00, 0x99]), Buffer.from("IHDR"), Buffer.alloc(8)]),
      "PNG truncated chunk"
    );
    expectUnsupported(makePng(0, 100), "PNG zero width");

    // JPEG errors
    expectUnsupported(Buffer.from([0xff, 0xd8, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]), "JPEG bad framing");
    expectUnsupported(Buffer.from([0xff, 0xd8, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]), "JPEG trailing FF");
    expectUnsupported(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x06, 0x01, 0x02, 0x03, 0x04, 0xff, 0xe0]), "JPEG truncated len");
    expectUnsupported(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]), "JPEG segLen < 2");
    expectUnsupported(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x50, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]), "JPEG truncated seg");
    expectUnsupported(Buffer.concat([Buffer.from([0xff, 0xd8]), jpegSeg(0xc0, Buffer.alloc(3)), Buffer.from([0xff, 0xd9, 0x00, 0x00])]), "JPEG short SOF");
    expectUnsupported(Buffer.concat([Buffer.from([0xff, 0xd8]), jpegSeg(0xe0, Buffer.from("JFIF\0\x01")), Buffer.from([0xff, 0xd9])]), "JPEG no SOF");

    // WebP errors
    const badRiff = Buffer.alloc(16);
    badRiff.write("RIFF", 0, "ascii");
    badRiff.writeUInt32LE(100, 4);
    badRiff.write("WEBP", 8, "ascii");
    expectUnsupported(badRiff, "WebP truncated RIFF");

    const tinyRiff = Buffer.alloc(16);
    tinyRiff.write("RIFF", 0, "ascii");
    tinyRiff.writeUInt32LE(2, 4);
    tinyRiff.write("WEBP", 8, "ascii");
    expectUnsupported(tinyRiff, "WebP riffSize < 4");

    const truncChunkHeader = Buffer.alloc(16);
    truncChunkHeader.write("RIFF", 0, "ascii");
    truncChunkHeader.writeUInt32LE(12, 4);
    truncChunkHeader.write("WEBP", 8, "ascii");
    const truncChunk = Buffer.concat([truncChunkHeader.subarray(0, 12), Buffer.from("VP8 "), Buffer.from([0xff, 0x00, 0x00, 0x00])]);
    truncChunk.writeUInt32LE(truncChunk.length - 8, 4);
    expectUnsupported(truncChunk, "WebP truncated chunk");

    expectUnsupported(wrapWebp([riffChunk("VP8X", Buffer.alloc(4))]), "WebP short VP8X");
    expectUnsupported(wrapWebp([riffChunk("VP8L", Buffer.from([0x00, 0x00, 0x00, 0x00, 0x00]))]), "WebP bad VP8L signature");
    expectUnsupported(wrapWebp([riffChunk("VP8 ", Buffer.alloc(10))]), "WebP bad VP8 start code");
    expectUnsupported(wrapWebp([riffChunk("ICCP", Buffer.from("abcd"))]), "WebP no frame chunk");
  });
});
