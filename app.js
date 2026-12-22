const mainCanvas = document.getElementById('mainCanvas');
const ctx = mainCanvas.getContext('2d', { willReadFrequently: true });
const overlayCanvas = document.getElementById('overlayCanvas');
const octx = overlayCanvas.getContext('2d');

const statusText = document.getElementById('statusText');
const dimText = document.getElementById('dimText');

// Estado de la aplicación
let originalImageData = null;
let historyStack = [];
let maskCanvas = document.createElement('canvas');
let mctx = maskCanvas.getContext('2d', { willReadFrequently: true });

let activeTool = null; // 'eyedropper' | 'mask-erase' | 'mask-restore'
let isDrawing = false;
let showMaskOverlay = false;

// --- Actualización de etiquetas de sliders ---
document.getElementById('colorTolerance').oninput = e => document.getElementById('tolVal').textContent = e.target.value;
document.getElementById('alphaThreshold').oninput = e => document.getElementById('alphaThreshVal').textContent = e.target.value;
document.getElementById('halftoneSize').oninput = e => document.getElementById('dotSizeVal').textContent = e.target.value;
document.getElementById('halftoneContrast').oninput = e => document.getElementById('htContrastVal').textContent = e.target.value;
document.getElementById('brushSize').oninput = e => document.getElementById('brushSizeVal').textContent = e.target.value;

// --- Carga de imagen ---
document.getElementById('imageUpload').addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const img = new Image();
  img.onload = () => {
    mainCanvas.width = overlayCanvas.width = maskCanvas.width = img.width;
    mainCanvas.height = overlayCanvas.height = maskCanvas.height = img.height;

    ctx.drawImage(img, 0, 0);
    originalImageData = ctx.getImageData(0, 0, img.width, img.height);
    
    // Inicializar máscara blanca (100% visible)
    mctx.fillStyle = '#ffffff';
    mctx.fillRect(0, 0, maskCanvas.width, maskCanvas.height);

    historyStack = [];
    saveState();
    dimText.textContent = `${img.width} x ${img.height} px`;
    statusText.textContent = 'Imagen cargada correctamente.';
  };
  img.src = URL.createObjectURL(file);
});

function saveState() {
  if (!mainCanvas.width) return;
  if (historyStack.length > 15) historyStack.shift();
  historyStack.push(ctx.getImageData(0, 0, mainCanvas.width, mainCanvas.height));
}

document.getElementById('btnUndo').onclick = () => {
  if (historyStack.length > 1) {
    historyStack.pop();
    ctx.putImageData(historyStack[historyStack.length - 1], 0, 0);
    statusText.textContent = 'Acción deshecha.';
  }
};

document.getElementById('btnReset').onclick = () => {
  if (!originalImageData) return;
  ctx.putImageData(originalImageData, 0, 0);
  mctx.fillStyle = '#ffffff';
  mctx.fillRect(0, 0, maskCanvas.width, maskCanvas.height);
  renderMaskOverlay();
  saveState();
  statusText.textContent = 'Imagen restaurada al original.';
};

// --- Utilidad para activar herramientas ---
function setTool(toolName, btnId) {
  document.querySelectorAll('.btn-tool').forEach(b => b.classList.remove('active'));
  if (activeTool === toolName) {
    activeTool = null;
    statusText.textContent = 'Herramienta desactivada.';
  } else {
    activeTool = toolName;
    document.getElementById(btnId).classList.add('active');
    statusText.textContent = `Herramienta activa: ${toolName}`;
  }
}

document.getElementById('btnEyedropper').onclick = () => setTool('eyedropper', 'btnEyedropper');
document.getElementById('btnMaskErase').onclick = () => setTool('mask-erase', 'btnMaskErase');
document.getElementById('btnMaskRestore').onclick = () => setTool('mask-restore', 'btnMaskRestore');

// --- Helper de Color ---
function hexToRgb(hex) {
  const res = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  return res ? { r: parseInt(res[1], 16), g: parseInt(res[2], 16), b: parseInt(res[3], 16) } : { r: 0, g: 0, b: 0 };
}

function rgbToHex(r, g, b) {
  return "#" + [r, g, b].map(x => x.toString(16).padStart(2, '0')).join('');
}

function getCanvasCoords(e) {
  const rect = mainCanvas.getBoundingClientRect();
  return {
    x: Math.floor((e.clientX - rect.left) * (mainCanvas.width / rect.width)),
    y: Math.floor((e.clientY - rect.top) * (mainCanvas.height / rect.height))
  };
}

// --- 1. Eliminación de Fondo (Desde bordes / Floodfill) ---
document.getElementById('btnAutoBg').onclick = () => {
  if (!mainCanvas.width) return;
  saveState();
  const imgData = ctx.getImageData(0, 0, mainCanvas.width, mainCanvas.height);
  const data = imgData.data;
  const tol = parseInt(document.getElementById('colorTolerance').value, 10);
  const w = mainCanvas.width;
  const h = mainCanvas.height;

  // Color de referencia: esquina superior izquierda
  const r0 = data[0], g0 = data[1], b0 = data[2];
  const visited = new Uint8Array(w * h);
  const stack = [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1]];

  while (stack.length > 0) {
    const [x, y] = stack.pop();
    if (x < 0 || x >= w || y < 0 || y >= h) continue;
    const idx = y * w + x;
    if (visited[idx]) continue;
    visited[idx] = 1;

    const p = idx * 4;
    const dist = Math.hypot(data[p] - r0, data[p + 1] - g0, data[p + 2] - b0);
    if (dist <= tol) {
      data[p + 3] = 0;
      stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
    }
  }
  ctx.putImageData(imgData, 0, 0);
  statusText.textContent = 'Fondo eliminado desde los bordes.';
};

// --- Eliminación de un color en específico ---
document.getElementById('btnRemoveColor').onclick = () => {
  if (!mainCanvas.width) return;
  saveState();
  const target = hexToRgb(document.getElementById('targetColor').value);
  const tol = parseInt(document.getElementById('colorTolerance').value, 10);
  const imgData = ctx.getImageData(0, 0, mainCanvas.width, mainCanvas.height);
  const data = imgData.data;

  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const dist = Math.hypot(data[i] - target.r, data[i + 1] - target.g, data[i + 2] - target.b);
    if (dist <= tol) {
      data[i + 3] = 0;
    }
  }
  ctx.putImageData(imgData, 0, 0);
  statusText.textContent = 'Color específico eliminado en todo el diseño.';
};

// --- 2. Sección Semitransparencias (Ecualizar Umbral Alfa) ---
document.getElementById('btnKillSemi').onclick = () => {
  if (!mainCanvas.width) return;
  saveState();
  const thresh = parseInt(document.getElementById('alphaThreshold').value, 10);
  const imgData = ctx.getImageData(0, 0, mainCanvas.width, mainCanvas.height);
  const data = imgData.data;

  for (let i = 0; i < data.length; i += 4) {
    data[i + 3] = data[i + 3] >= thresh ? 255 : 0;
  }
  ctx.putImageData(imgData, 0, 0);
  statusText.textContent = `Semitransparencias eliminadas (Umbral: ${thresh}).`;
};

// --- 3. Semitonos (Halftone) desde 1px ---
document.getElementById('btnApplyHalftone').onclick = () => {
  if (!mainCanvas.width) return;
  saveState();
  const cellSize = Math.max(1, parseInt(document.getElementById('halftoneSize').value, 10));
  const shape = document.getElementById('halftoneShape').value;
  const contrast = parseFloat(document.getElementById('halftoneContrast').value);

  const w = mainCanvas.width;
  const h = mainCanvas.height;
  const srcData = ctx.getImageData(0, 0, w, h).data;

  ctx.clearRect(0, 0, w, h);

  for (let y = 0; y < h; y += cellSize) {
    for (let x = 0; x < w; x += cellSize) {
      let r = 0, g = 0, b = 0, a = 0, count = 0;

      for (let cy = 0; cy < cellSize && y + cy < h; cy++) {
        for (let cx = 0; cx < cellSize && x + cx < w; cx++) {
          const i = ((y + cy) * w + (x + cx)) * 4;
          if (srcData[i + 3] > 20) {
            r += srcData[i];
            g += srcData[i + 1];
            b += srcData[i + 2];
            a += srcData[i + 3];
            count++;
          }
        }
      }

      if (count === 0) continue;

      r = Math.round(r / count);
      g = Math.round(g / count);
      b = Math.round(b / count);
      a = a / count;

      // Luminosidad para calcular el tamaño del punto
      const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      let scale = (a / 255) * contrast;
      if (cellSize === 1) {
        // Trama mínima 1px exacta
        if (scale * (0.4 + lum * 0.6) > 0.35) {
          ctx.fillStyle = `rgb(${r},${g},${b})`;
          ctx.fillRect(x, y, 1, 1);
        }
        continue;
      }

      const radius = Math.min(cellSize / 2, (cellSize / 2) * scale * (0.55 + lum * 0.45));
      if (radius < 0.35) continue;

      ctx.fillStyle = `rgb(${r},${g},${b})`;
      if (shape === 'circle') {
        ctx.beginPath();
        ctx.arc(x + cellSize / 2, y + cellSize / 2, radius, 0, Math.PI * 2);
        ctx.fill();
      } else {
        const size = radius * 2;
        ctx.fillRect(x + (cellSize - size) / 2, y + (cellSize - size) / 2, size, size);
      }
    }
  }
  statusText.textContent = `Semitono aplicado (Trama: ${cellSize}px).`;
};

// --- 4. Máscara de Capas (Pincel Borrar / Restaurar) ---
function applyMaskToImage() {
  if (!originalImageData) return;
  const imgData = ctx.getImageData(0, 0, mainCanvas.width, mainCanvas.height);
  const maskData = mctx.getImageData(0, 0, maskCanvas.width, maskCanvas.height).data;
  const d = imgData.data;

  for (let i = 0; i < d.length; i += 4) {
    // Si la máscara es negra en ese píxel, oculta; si es blanca, muestra
    if (maskData[i] < 128) {
      d[i + 3] = 0;
    } else if (d[i + 3] === 0) {
      d[i] = originalImageData.data[i];
      d[i + 1] = originalImageData.data[i + 1];
      d[i + 2] = originalImageData.data[i + 2];
      d[i + 3] = originalImageData.data[i + 3];
    }
  }
  ctx.putImageData(imgData, 0, 0);
  renderMaskOverlay();
}

function renderMaskOverlay() {
  octx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);
  if (!showMaskOverlay) return;
  const maskData = mctx.getImageData(0, 0, maskCanvas.width, maskCanvas.height).data;
  const ov = octx.createImageData(overlayCanvas.width, overlayCanvas.height);
  for (let i = 0; i < maskData.length; i += 4) {
    if (maskData[i] < 128) {
      ov.data[i] = 255;     // Rojo translúcido donde está enmascarado
      ov.data[i + 1] = 0;
      ov.data[i + 2] = 0;
      ov.data[i + 3] = 110;
    }
  }
  octx.putImageData(ov, 0, 0);
}

document.getElementById('btnToggleMaskOverlay').onclick = () => {
  showMaskOverlay = !showMaskOverlay;
  renderMaskOverlay();
  statusText.textContent = showMaskOverlay ? 'Vista de máscara activada (rojo).' : 'Vista de máscara desactivada.';
};

document.getElementById('btnInvertMask').onclick = () => {
  const mData = mctx.getImageData(0, 0, maskCanvas.width, maskCanvas.height);
  for (let i = 0; i < mData.data.length; i += 4) {
    const val = mData.data[i] < 128 ? 255 : 0;
    mData.data[i] = mData.data[i + 1] = mData.data[i + 2] = val;
  }
  mctx.putImageData(mData, 0, 0);
  applyMaskToImage();
  saveState();
  statusText.textContent = 'Máscara invertida.';
};

// --- Eventos de Mouse en el Lienzo ---
mainCanvas.addEventListener('mousedown', (e) => {
  if (!mainCanvas.width) return;
  const { x, y } = getCanvasCoords(e);

  if (activeTool === 'eyedropper') {
    const pixel = ctx.getImageData(x, y, 1, 1).data;
    const hex = rgbToHex(pixel[0], pixel[1], pixel[2]);
    document.getElementById('targetColor').value = hex;
    statusText.textContent = `Color capturado: ${hex}. Pulsa "Borrar Color Seleccionado".`;
    return;
  }

  if (activeTool === 'mask-erase' || activeTool === 'mask-restore') {
    isDrawing = true;
    saveState();
    paintMask(x, y);
  }
});

mainCanvas.addEventListener('mousemove', (e) => {
  if (!isDrawing) return;
  const { x, y } = getCanvasCoords(e);
  paintMask(x, y);
});

window.addEventListener('mouseup', () => {
  isDrawing = false;
});

function paintMask(x, y) {
  const size = parseInt(document.getElementById('brushSize').value, 10);
  mctx.beginPath();
  mctx.arc(x, y, size / 2, 0, Math.PI * 2);
  mctx.fillStyle = activeTool === 'mask-erase' ? '#000000' : '#ffffff';
  mctx.fill();
  applyMaskToImage();
}

// --- Cambio de Fondo del Lienzo ---
document.querySelectorAll('.swatch').forEach(btn => {
  btn.onclick = () => {
    document.querySelectorAll('.swatch').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    const wrapper = document.getElementById('canvasWrapper');
    const bg = btn.dataset.bg;
    if (bg === 'checker') {
      wrapper.classList.add('checker');
      wrapper.style.backgroundColor = '';
    } else {
      wrapper.classList.remove('checker');
      wrapper.style.backgroundColor = bg;
    }
  };
});

// --- Exportación PNG ---
document.getElementById('btnExport').onclick = () => {
  if (!mainCanvas.width) return;
  const link = document.createElement('a');
  link.download = `NGD_DTF_Editado_${Date.now()}.png`;
  link.href = mainCanvas.toDataURL('image/png');
  link.click();
  statusText.textContent = 'PNG exportado correctamente.';
};
