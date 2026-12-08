/**
 * Pure binary header & C2PA/XMP provenance marker parser for PNG, JPEG, and WebP.
 * Zero external dependencies; operates strictly over in-memory Buffers (Node >= 18).
 */

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const XMP_PROVENANCE_RE = /c2pa:|dcterms:provenance/i;
const C2PA_ASCII_RE = /c2pa/i;

function unsupported(message) {
  const err = new Error(message);
  err.code = "UNSUPPORTED_IMAGE_FORMAT";
  return err;
}

function hasXmpMarker(slice) {
  return XMP_PROVENANCE_RE.test(slice.toString("latin1"));
}

function resolveC2pa(nativeContainer, hasNative, hasXmp) {
  if (hasNative) {
    return { present: true, container: nativeContainer };
  }
  if (hasXmp) {
    return { present: true, container: "xmp-provenance" };
  }
  return { present: false, container: null };
}

function parsePng(buf) {
  let offset = 8;
  let width = 0;
  let height = 0;
  let hasNative = false;
  let hasXmp = false;

  while (offset + 12 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.toString("ascii", offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > buf.length) {
      throw unsupported(`Truncated PNG chunk "${type}".`);
    }

    if (type === "IHDR") {
      if (length < 13) {
        throw unsupported("Invalid PNG IHDR chunk length.");
      }
      width = buf.readUInt32BE(dataStart);
      height = buf.readUInt32BE(dataStart + 4);
    } else if (type === "caBX") {
      hasNative = true;
    } else if ((type === "iTXt" || type === "tEXt") && hasXmpMarker(buf.subarray(dataStart, dataEnd))) {
      hasXmp = true;
    }

    offset = dataEnd + 4;
    if (type === "IEND") {
      break;
    }
  }

  if (width < 1 || height < 1) {
    throw unsupported("PNG is missing valid IHDR dimensions.");
  }

  return {
    mime: "image/png",
    width,
    height,
    c2pa: resolveC2pa("png-caBX", hasNative, hasXmp),
  };
}

function parseJpeg(buf) {
  let offset = 2;
  let width = 0;
  let height = 0;
  let hasNative = false;
  let hasXmp = false;

  while (offset < buf.length) {
    if (buf[offset] !== 0xff) {
      throw unsupported("Invalid JPEG marker framing.");
    }
    while (offset < buf.length && buf[offset] === 0xff) {
      offset += 1;
    }
    if (offset >= buf.length) {
      throw unsupported("Truncated JPEG marker.");
    }

    const marker = buf[offset];
    offset += 1;

    if (marker === 0xd9 || marker === 0xda) {
      break;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      continue;
    }

    if (offset + 2 > buf.length) {
      throw unsupported("Truncated JPEG segment length.");
    }
    const segLen = buf.readUInt16BE(offset);
    if (segLen < 2 || offset + segLen > buf.length) {
      throw unsupported("Invalid or truncated JPEG segment.");
    }

    const payloadStart = offset + 2;
    const payloadEnd = offset + segLen;

    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      if (segLen < 7) {
        throw unsupported("Truncated JPEG SOF segment.");
      }
      height = buf.readUInt16BE(offset + 3);
      width = buf.readUInt16BE(offset + 5);
    } else if (marker === 0xeb) {
      const payloadStr = buf.subarray(payloadStart, payloadEnd).toString("latin1");
      if (payloadStr.includes("jumb") && C2PA_ASCII_RE.test(payloadStr)) {
        hasNative = true;
      }
    } else if (marker === 0xe1 && hasXmpMarker(buf.subarray(payloadStart, payloadEnd))) {
      hasXmp = true;
    }

    offset = payloadEnd;
  }

  if (width < 1 || height < 1) {
    throw unsupported("JPEG is missing valid SOF dimensions.");
  }

  return {
    mime: "image/jpeg",
    width,
    height,
    c2pa: resolveC2pa("jpeg-app11-jumbf", hasNative, hasXmp),
  };
}

function parseWebp(buf) {
  const riffSize = buf.readUInt32LE(4);
  const riffEnd = riffSize + 8;
  if (riffSize < 4 || riffEnd > buf.length) {
    throw unsupported("Truncated WebP RIFF container.");
  }

  let offset = 12;
  let width = 0;
  let height = 0;
  let hasNative = false;
  let hasXmp = false;

  while (offset + 8 <= riffEnd) {
    const fourCC = buf.toString("ascii", offset, offset + 4);
    const chunkSize = buf.readUInt32LE(offset + 4);
    const dataStart = offset + 8;
    const dataEnd = dataStart + chunkSize;
    if (dataEnd > riffEnd) {
      throw unsupported(`Truncated WebP chunk "${fourCC}".`);
    }

    if (fourCC === "VP8X") {
      if (chunkSize < 10) {
        throw unsupported("Invalid WebP VP8X chunk.");
      }
      width = 1 + (buf[dataStart + 4] | (buf[dataStart + 5] << 8) | (buf[dataStart + 6] << 16));
      height = 1 + (buf[dataStart + 7] | (buf[dataStart + 8] << 8) | (buf[dataStart + 9] << 16));
    } else if (fourCC === "VP8L" && width === 0) {
      if (chunkSize < 5 || buf[dataStart] !== 0x2f) {
        throw unsupported("Invalid WebP VP8L chunk.");
      }
      const bits = buf.readUInt32LE(dataStart + 1);
      width = (bits & 0x3fff) + 1;
      height = ((bits >>> 14) & 0x3fff) + 1;
    } else if (fourCC === "VP8 " && width === 0) {
      if (
        chunkSize < 10 ||
        buf[dataStart + 3] !== 0x9d ||
        buf[dataStart + 4] !== 0x01 ||
        buf[dataStart + 5] !== 0x2a
      ) {
        throw unsupported("Invalid WebP VP8 chunk.");
      }
      width = buf.readUInt16LE(dataStart + 6) & 0x3fff;
      height = buf.readUInt16LE(dataStart + 8) & 0x3fff;
    } else if (fourCC === "C2PA") {
      hasNative = true;
    } else if (fourCC === "XMP " && hasXmpMarker(buf.subarray(dataStart, dataEnd))) {
      hasXmp = true;
    }

    offset = dataEnd + (chunkSize & 1);
  }

  if (width < 1 || height < 1) {
    throw unsupported("WebP is missing valid frame dimensions.");
  }

  return {
    mime: "image/webp",
    width,
    height,
    c2pa: resolveC2pa("webp-c2pa-chunk", hasNative, hasXmp),
  };
}

/**
 * Parses dimensions, MIME type, and C2PA/XMP provenance marker presence from an image Buffer.
 * @param {Buffer} buf
 * @returns {{ mime: string, width: number, height: number, c2pa: { present: boolean, container: string | null } }}
 */
export function readImageInfo(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) {
    throw unsupported("Input must be a valid PNG, JPEG, or WebP Buffer.");
  }

  if (buf.subarray(0, 8).equals(PNG_SIG)) {
    return parsePng(buf);
  }
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    return parseJpeg(buf);
  }
  if (buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") {
    return parseWebp(buf);
  }

  throw unsupported("Unsupported image format (expected PNG, JPEG, or WebP).");
}
