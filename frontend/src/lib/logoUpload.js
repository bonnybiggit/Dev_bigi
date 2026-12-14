export const MAX_LOGO_BYTES = 256 * 1024;
export const MAX_LOGO_DIMENSION = 1024;
const extensions = {
  "image/png": /\.png$/i,
  "image/jpeg": /\.jpe?g$/i,
  "image/webp": /\.webp$/i,
};

export async function prepareLogoUpload(file) {
  if (!file || !extensions[file.type]?.test(file.name))
    throw Error("Choose a PNG, JPG or WebP image file.");
  if (!file.size || file.size > MAX_LOGO_BYTES)
    throw Error("Choose a logo up to 256 KiB.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const text = (start, end) => String.fromCharCode(...bytes.slice(start, end));
  const signature =
    file.type === "image/png"
      ? [137, 80, 78, 71, 13, 10, 26, 10].every((byte, i) => bytes[i] === byte)
      : file.type === "image/jpeg"
        ? bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
        : text(0, 4) === "RIFF" && text(8, 12) === "WEBP";
  if (!signature)
    throw Error(
      "This file does not match its image type. Choose a valid PNG, JPG or WebP.",
    );
  const source = URL.createObjectURL(file);
  try {
    const image = await new Promise((resolve, reject) => {
      const value = new Image();
      value.onload = () => resolve(value);
      value.onerror = () =>
        reject(
          Error("This image could not be opened. Choose a different logo."),
        );
      value.src = source;
    });
    if (
      !image.naturalWidth ||
      !image.naturalHeight ||
      image.naturalWidth > MAX_LOGO_DIMENSION ||
      image.naturalHeight > MAX_LOGO_DIMENSION
    )
      throw Error("Use a logo no larger than 1024 × 1024 pixels.");
    let preview,
      contentType = file.type;
    if (file.type === "image/webp") {
      // Normalize locally: the server, backups and LAN reuse validated PNG bytes.
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext("2d");
      if (!context)
        throw Error(
          "Image conversion is unavailable. Choose a PNG or JPG instead.",
        );
      context.drawImage(image, 0, 0);
      preview = canvas.toDataURL("image/png");
      contentType = "image/png";
    } else
      preview = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(Error("Unable to read this image."));
        reader.readAsDataURL(file);
      });
    const data = preview.split(",")[1];
    if (
      !preview.startsWith("data:" + contentType + ";base64,") ||
      !data ||
      atob(data).length > MAX_LOGO_BYTES
    )
      throw Error(
        "The converted logo exceeds 256 KiB. Choose a smaller image or a PNG/JPG.",
      );
    return { payload: { contentType, data }, preview };
  } finally {
    URL.revokeObjectURL(source);
  }
}
