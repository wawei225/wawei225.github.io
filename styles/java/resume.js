// Draws resume.pdf on the page, so the time spent on it counts like on any other page.
import { getDocument, GlobalWorkerOptions, TextLayer } from './pdfjs/pdf.min.mjs';

GlobalWorkerOptions.workerSrc = new URL('./pdfjs/pdf.worker.min.mjs', import.meta.url).href;

const PHONE = matchMedia('(max-width: 700px)');
const PHONE_MARGIN = 14; // points of white kept around the text on a phone, which makes the text larger
const READING_SCALE = 1.35; // zoomed in, 10 point text is shown at 13.5 pixels
const MAX_PIXELS = 12e6; // phones refuse larger pictures

const view = document.getElementById('view');
const status = document.getElementById('status');
const zoomButton = document.getElementById('zoom');

const pages = [];
let zoomed = false;

async function addPage(pdf, number) {
  const page = await pdf.getPage(number);
  const { width, height } = page.getViewport({ scale: 1 });
  const text = await page.getTextContent();

  // Where the text starts and ends, to leave out the empty margins on a phone.
  const items = text.items.filter((item) => item.str?.trim());
  const left = Math.min(width, ...items.map((item) => item.transform[4]));
  const right = Math.max(0, ...items.map((item) => item.transform[4] + item.width));

  const crop = document.createElement('div');
  crop.className = 'resume-crop';
  const sheet = document.createElement('div');
  sheet.className = 'resume-page';
  const canvas = document.createElement('canvas');
  const layer = document.createElement('div');
  layer.className = 'resume-text';
  sheet.append(canvas, layer);
  crop.append(sheet);

  // Sharp enough to zoom in with two fingers.
  const wanted = (Math.max(view.clientWidth, width * READING_SCALE) / width) * Math.max(2, devicePixelRatio) * 1.25;
  const viewport = page.getViewport({ scale: Math.min(wanted, Math.sqrt(MAX_PIXELS / (width * height))) });
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  await page.render({ canvas, viewport }).promise;

  try {
    await new TextLayer({ textContentSource: text, container: layer, viewport: page.getViewport({ scale: 1 }) }).render();
  } catch { layer.remove(); } // only needed for selecting text

  for (const { url, rect } of await page.getAnnotations()) {
    if (!url) continue;
    const link = document.createElement('a');
    const own = new URL(url).host === location.host;
    // Its own code tells a click here apart from a click in the PDF file, which carries ref=resume.
    link.href = own ? 'index.html?ref=resume_page' : url;
    if (url.startsWith('mailto:')) Object.assign(link.dataset, { item: 'email', itemType: 'link' });
    link.setAttribute('aria-label', own ? 'Portfolio home page' : url.replace(/^mailto:/, 'Email '));
    const [x1, y1, x2, y2] = rect;
    Object.assign(link.style, {
      left: `${(x1 / width) * 100}%`, top: `${((height - y2) / height) * 100}%`,
      width: `${((x2 - x1) / width) * 100}%`, height: `${((y2 - y1) / height) * 100}%`,
    });
    sheet.append(link);
  }
  pages.push({ crop, sheet, layer, width, height, left, right });
}

function layout() {
  const phone = PHONE.matches;
  if (!phone) zoomed = false;
  for (const { crop, sheet, layer, width, height, left, right } of pages) {
    const from = phone ? Math.max(0, left - PHONE_MARGIN) : 0;
    const to = phone ? Math.min(width, right + PHONE_MARGIN) : width;
    const fit = view.clientWidth / (to - from);
    const scale = zoomed ? Math.max(READING_SCALE, fit) : fit;
    Object.assign(crop.style, { width: `${(to - from) * scale}px`, height: `${height * scale}px` });
    Object.assign(sheet.style, { left: `${-from * scale}px`, width: `${width * scale}px`, height: `${height * scale}px` });
    layer.style.setProperty('--total-scale-factor', scale);
    zoomButton.hidden = !phone || (!zoomed && fit >= READING_SCALE);
  }
  zoomButton.textContent = zoomed ? 'Fit page' : 'Zoom in';
}

// Zooms while keeping the given point of the page under the finger.
function toggleZoom(clientX, clientY) {
  const before = pages[0].crop.getBoundingClientRect();
  const [x, y] = [(clientX - before.left) / before.width, (clientY - before.top) / before.height];
  zoomed = !zoomed;
  layout();
  const after = pages[0].crop.getBoundingClientRect();
  view.scrollLeft += after.left + x * after.width - clientX;
  scrollBy({ top: after.top + y * after.height - clientY, behavior: 'instant' });
}

async function start() {
  const pdf = await getDocument({ url: 'resume.pdf', isEvalSupported: false }).promise;
  for (let number = 1; number <= pdf.numPages; number += 1) await addPage(pdf, number);
  status.remove();
  view.classList.add('ready');
  view.append(...pages.map(({ crop }) => crop));
  layout();
  new ResizeObserver(layout).observe(view);

  zoomButton.addEventListener('click', () => toggleZoom(0, Math.max(0, view.getBoundingClientRect().top)));
  view.addEventListener('click', (event) => {
    if (PHONE.matches && !zoomButton.hidden && !event.target.closest('a') && getSelection().isCollapsed) toggleZoom(event.clientX, event.clientY);
  });
}

start().catch((error) => {
  console.error('could not show the resume:', error);
  status.firstChild.textContent = 'The resume could not be shown here. Please ';
});
