// Fotos do anúncio no painel: reduz cada foto no navegador antes do envio
// (ADR-002 §3). O lado maior fica com até 2048 px, em JPEG; a imagem é redesenhada,
// então sai sem os metadados da câmera. O servidor confere e limpa tudo de novo:
// se o navegador não conseguir abrir a foto, ela vai como está.
(() => {
  const MAX_SIDE = 2048;
  const QUALITY = 0.85;

  const supported =
    typeof createImageBitmap === "function" &&
    typeof DataTransfer === "function" &&
    typeof HTMLCanvasElement !== "undefined" &&
    typeof HTMLCanvasElement.prototype.toBlob === "function";
  if (!supported) return;

  function canvasOf(width, height) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }

  function draw(canvas, source, background) {
    const context = canvas.getContext("2d");
    if (!context) throw new Error("canvas indisponível");
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    if (background) {
      // JPEG não tem transparência: fundo branco no lugar.
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
    }
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
  }

  async function resize(file) {
    // A orientação da câmera já vem aplicada ao desenhar.
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    try {
      const largest = Math.max(bitmap.width, bitmap.height);
      const scale = Math.min(1, MAX_SIDE / largest);
      // Foto pequena em JPEG: não vale recomprimir; o servidor tira os metadados.
      if (scale === 1 && file.type === "image/jpeg") return file;
      const targetWidth = Math.max(1, Math.round(bitmap.width * scale));
      const targetHeight = Math.max(1, Math.round(bitmap.height * scale));
      // Reduz pela metade enquanto der, para não serrilhar.
      let source = bitmap;
      let width = bitmap.width;
      let height = bitmap.height;
      while (width / 2 >= targetWidth && height / 2 >= targetHeight) {
        width = Math.round(width / 2);
        height = Math.round(height / 2);
        const step = canvasOf(width, height);
        draw(step, source, false);
        source = step;
      }
      const canvas = canvasOf(targetWidth, targetHeight);
      draw(canvas, source, true);
      const blob = await new Promise((done) => canvas.toBlob(done, "image/jpeg", QUALITY));
      if (!blob) return file;
      const name = `${file.name.replace(/\.[^.]*$/, "") || "foto"}.jpg`;
      return new File([blob], name, { type: "image/jpeg", lastModified: file.lastModified });
    } finally {
      bitmap.close();
    }
  }

  document.addEventListener("submit", async (event) => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement) || !form.hasAttribute("data-photo-upload")) return;
    if (form.dataset.prepared === "1") return;
    const input = form.querySelector('input[type="file"]');
    if (!input?.files || input.files.length === 0) return;
    event.preventDefault();
    const status = form.querySelector("[data-photo-status]");
    const button = form.querySelector('button[type="submit"]');
    if (button) button.disabled = true;
    if (status) status.textContent = "Preparando as fotos…";
    const transfer = new DataTransfer();
    for (const file of input.files) {
      try {
        transfer.items.add(await resize(file));
      } catch {
        transfer.items.add(file);
      }
    }
    input.files = transfer.files;
    form.dataset.prepared = "1";
    if (status) status.textContent = "Enviando…";
    form.submit();
  });
})();
