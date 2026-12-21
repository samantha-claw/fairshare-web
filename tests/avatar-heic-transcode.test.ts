// @vitest-environment node
// #345: an iPhone writes HEIC by default and most browsers cannot render it in an `<img>`, so a
// selfie avatar was visible to the person who uploaded it (Safari decodes it) and to nobody else.
//
// The conversion is a pure function with its decoder and encoder injected, so these assert what it
// does to the bytes without pretending a canvas exists in this environment. What that cannot prove is
// the fidelity of a real decode - that is a browser check, and the test says so rather than implying
// otherwise.
import { describe, expect, it, vi } from "vitest";
import {
  AVATAR_MAX_BYTES,
  AVATAR_MAX_EDGE,
  prepareAvatarForUpload,
  validateAvatarFile,
} from "@/lib/avatar-file";

const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46]);

function fileOf(type: string, name = "photo", size = 8): File {
  return new File([new Uint8Array(size)], name, { type });
}

/** A decoder that reports the given size and records that it was asked. */
function decodeOf(width: number, height: number) {
  return vi.fn(async (blob: Blob) => {
    void blob;
    return { width, height, close: vi.fn() };
  });
}

/** An encoder that returns a JPEG of the given size and records the dimensions it was given. */
function encodeOf(bytes = 8) {
  return vi.fn(async (image: unknown, width: number, height: number) => {
    // Recorded, not read: the assertions take the dimensions from `mock.calls`.
    void image;
    void width;
    void height;
    return new Blob([new Uint8Array(bytes)], { type: "image/jpeg" });
  });
}

describe("#345 a HEIC avatar is converted before it is stored", () => {
  it("converts HEIC to JPEG and the result is a type the app already accepts", async () => {
    const decode = decodeOf(2000, 1500);
    const encode = encodeOf();
    const result = await prepareAvatarForUpload(fileOf("image/heic", "selfie.heic"), { decode, encode });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.transcoded).toBe(true);
    expect(result.file.type).toBe("image/jpeg");
    expect(result.file.name).toBe("selfie.jpg");
    // The stored object must pass the same validator the picker uses, or the bucket refuses it.
    expect(validateAvatarFile(result.file)).toBeNull();
  });

  it("converts HEIF too, not only HEIC", async () => {
    const result = await prepareAvatarForUpload(fileOf("image/heif", "img.heif"), {
      decode: decodeOf(800, 600),
      encode: encodeOf(),
    });

    expect(result.ok && result.file.type).toBe("image/jpeg");
  });

  it("shrinks a large picture to the longest edge and keeps the aspect ratio", async () => {
    const encode = encodeOf();
    await prepareAvatarForUpload(fileOf("image/heic"), { decode: decodeOf(4000, 3000), encode });

    expect(encode).toHaveBeenCalledTimes(1);
    const [, width, height] = encode.mock.calls[0];
    expect(Math.max(width, height)).toBe(AVATAR_MAX_EDGE);
    expect(width).toBe(1024);
    expect(height).toBe(768);
  });

  it("does not enlarge a picture that is already small", async () => {
    const encode = encodeOf();
    await prepareAvatarForUpload(fileOf("image/heic"), { decode: decodeOf(640, 480), encode });

    const [, width, height] = encode.mock.calls[0];
    expect([width, height]).toEqual([640, 480]);
  });

  it("refuses, rather than storing, a HEIC this browser cannot decode", async () => {
    const encode = encodeOf();
    const result = await prepareAvatarForUpload(fileOf("image/heic"), {
      decode: vi.fn(async () => {
        throw new Error("no decoder");
      }),
      encode,
    });

    expect(result).toEqual({ ok: false, problem: "undecodable" });
    expect(encode).not.toHaveBeenCalled();
  });

  it("refuses when the browser has a canvas but cannot produce a JPEG", async () => {
    const result = await prepareAvatarForUpload(fileOf("image/heic"), {
      decode: decodeOf(800, 600),
      encode: vi.fn(async () => null),
    });

    expect(result).toEqual({ ok: false, problem: "undecodable" });
  });

  it("re-checks the size after conversion, because the output is what the bucket sees", async () => {
    const result = await prepareAvatarForUpload(fileOf("image/heic"), {
      decode: decodeOf(800, 600),
      encode: encodeOf(AVATAR_MAX_BYTES + 1),
    });

    expect(result).toEqual({ ok: false, problem: "size" });
  });

  it("releases the decoded bitmap even when the conversion fails", async () => {
    const close = vi.fn();
    await prepareAvatarForUpload(fileOf("image/heic"), {
      decode: vi.fn(async () => ({ width: 800, height: 600, close })),
      encode: vi.fn(async () => null),
    });

    expect(close).toHaveBeenCalledTimes(1);
  });
});

describe("#345 every other format is stored as it was chosen", () => {
  for (const type of ["image/jpeg", "image/png", "image/webp", "image/gif"]) {
    it(`leaves ${type} alone, byte for byte`, async () => {
      const decode = vi.fn(async () => ({ width: 100, height: 100 }));
      const encode = encodeOf();
      const chosen = fileOf(type);

      const result = await prepareAvatarForUpload(chosen, { decode, encode });

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.transcoded).toBe(false);
      // The same object, not a copy: nothing re-encodes a file that already works everywhere.
      expect(result.file).toBe(chosen);
      expect(decode).not.toHaveBeenCalled();
      expect(encode).not.toHaveBeenCalled();
    });
  }

  it("a JPEG's bytes are unchanged, so the picture does not lose quality to this change", async () => {
    const chosen = new File([JPEG_BYTES], "photo.jpg", { type: "image/jpeg" });
    const result = await prepareAvatarForUpload(chosen, {});
    expect(result.ok && result.file).toBe(chosen);
  });
});
