import { createClient } from '@supabase/supabase-js';
import { jsPDF } from 'jspdf';
import './style.css';

const categories = ['Our Memories'];
const localDbName = 'little-world-memory-book';
const localStoreName = 'photos';
const bundledMemories = [
  { id: '62ae11e9-1cbe-47da-a783-75c115be7c8d', position: 0, image_url: '/memories/memory-01.jpg' },
  { id: 'a93e127f-351f-410d-aca1-d003edfc83ed', position: 1, image_url: '/memories/memory-02.jpg' },
  { id: '86bbdadf-e4f6-4ebb-9cee-039916153c35', position: 2, image_url: '/memories/memory-03.jpg' },
  { id: '38f90166-b52e-4942-8eec-3af047fff560', position: 3, image_url: '/memories/memory-04.jpg' },
  { id: 'f01db1aa-9f55-449d-a9f5-03bdbbc3f05a', position: 4, image_url: '/memories/memory-05.jpg' },
  { id: 'c7fad1bf-28ac-4f36-b0b7-1308c3b90038', position: 5, image_url: '/memories/memory-06.jpg' },
  { id: 'daac6c4c-fa8c-44ab-9b93-c6e952a7f782', position: 6, image_url: '/memories/memory-07.jpg' },
  { id: '535c355f-978b-4574-a6ed-ddb7c0f740ba', position: 7, image_url: '/memories/memory-08.jpg' },
].map((entry) => ({ ...entry, title: 'A little moment ♡', caption: '', memory_date: null, category: categories[0], bundled: true }));
const configuredUrl = import.meta.env.VITE_SUPABASE_URL?.trim();
const configuredKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim();
const supabase = configuredUrl && configuredKey && !configuredUrl.includes('your-project')
  ? createClient(configuredUrl, configuredKey)
  : null;

const state = {
  entries: [],
  owner: null,
  cameraStream: null,
  partnerCameraStream: null,
  boothBlob: null,
  boothUrl: null,
  partnerBlob: null,
  partnerUrl: null,
  boothSourceBlob: null,
  partnerSourceBlob: null,
  faceLandmarker: null,
  faceLandmarkerPromise: null,
  faceLandmarks: { booth: null, partner: null },
  faceVideoTimes: { booth: -1, partner: -1 },
  faceLastVideoTime: { booth: -1, partner: -1 },
  faceDetectionTimes: { booth: 0, partner: 0 },
  faceLandmarkerBusy: false,
  combinedBlob: null,
  combinedUrl: null,
  handoffId: null,
  handoffImageUrl: null,
  tracks: [],
  trackIndex: -1,
  dialogIndex: 0,
};
const imageUrls = new Map();
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

function openLocalDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(localDbName, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(localStoreName, { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function localRequest(mode, operation) {
  const db = await openLocalDb();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(localStoreName, mode);
    const request = operation(transaction.objectStore(localStoreName));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    transaction.oncomplete = () => db.close();
  });
}

function imageFor(entry) {
  if (entry.image_url) return entry.image_url;
  if (!entry.image_blob) return '';
  if (!imageUrls.has(entry.id)) imageUrls.set(entry.id, URL.createObjectURL(entry.image_blob));
  return imageUrls.get(entry.id);
}

function includeBundledMemories(entries) {
  const memoriesById = new Map(bundledMemories.map((entry) => [entry.id, entry]));
  entries.forEach((entry) => memoriesById.set(entry.id, entry));
  return [...memoriesById.values()];
}

function isEditable() {
  return !supabase || Boolean(state.owner);
}

function setCloudStatus(message, mode = 'local') {
  const status = $('#cloud-status');
  status.className = `cloud-status ${mode}`;
  status.innerHTML = `<span class="status-dot"></span><span>${escapeHtml(message)}</span>`;
}

function setOwnerUi() {
  $('#owner-signout').hidden = !state.owner;
  $('#owner-form button[type="submit"]').hidden = Boolean(state.owner);
  $('#owner-email').disabled = Boolean(state.owner);
  $('#owner-password').disabled = Boolean(state.owner);
  $('#owner-message').textContent = state.owner
    ? 'You are signed in as the owner. Shared scrapbook edits are enabled.'
    : 'Only the owner account can edit shared memories. Visitors can browse without an account.';
  renderGallery();
}

async function loadEntries() {
  if (!supabase) {
    try {
      const localEntries = await localRequest('readonly', (store) => store.getAll());
      state.entries = includeBundledMemories(localEntries);
      setCloudStatus(`${bundledMemories.length} bundled photos · new uploads stay on this device`, 'local');
    } catch (error) {
      setCloudStatus('Local photo storage is unavailable in this browser', 'error');
      state.entries = [];
    }
    renderGallery();
    return;
  }

  setCloudStatus('Loading shared memories…', 'loading');
  const { data, error } = await supabase.from('memory_book_entries').select('*').order('position').order('created_at', { ascending: false });
  if (error) {
    setCloudStatus('Could not load shared memories. Check Supabase setup.', 'error');
    $('#booth-hint').textContent = `Shared gallery unavailable: ${error.message}`;
    return;
  }
  const sharedEntries = data.map((entry) => ({
    ...entry,
    image_url: supabase.storage.from('memory-book').getPublicUrl(entry.storage_path).data.publicUrl,
  }));
  state.entries = includeBundledMemories(sharedEntries);
  setCloudStatus(state.owner ? 'Shared online · owner editing enabled' : 'Shared online · public view', state.owner ? 'online owner' : 'online');
  renderGallery();
}

function renderEmptyState() {
  const editAction = isEditable()
    ? '<label class="button button-small button-primary" for="memory-upload">Add your first photo ＋</label>'
    : '<p>Our first shared pages will appear here soon.</p>';
  return `<div class="empty-scrapbook"><span class="empty-flower">✿</span><p class="handwritten">A page waiting for its first story.</p><p>Add the photos that make you think of us.</p>${editAction}<span class="empty-stamp">made for us<br />♡</span></div>`;
}

function renderGallery() {
  if (!$('#memory-gallery')) return;
  const visible = state.entries.slice().sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  $('#page-note').innerHTML = '<span>✎</span> Our story, kept close.';
  const cards = visible.map((entry, index) => {
    const image = imageFor(entry);
    const editControls = isEditable() && !entry.bundled ? `
      <div class="polaroid-tools" aria-label="Memory actions">
        <button type="button" data-action="move-up" data-id="${entry.id}" aria-label="Move photo earlier" ${index === 0 ? 'disabled' : ''}>↑</button>
        <button type="button" data-action="delete" data-id="${entry.id}" aria-label="Delete memory">×</button>
      </div>` : '';
    return `<article class="polaroid-card photo-card tilt-${(index % 5) + 1}" draggable="${isEditable() && !entry.bundled}" data-id="${entry.id}">
      <button class="photo-button" type="button" data-action="open" data-id="${entry.id}" aria-label="View a little memory">
        <img src="${escapeHtml(image)}" alt="A little memory" loading="lazy" />
      </button>
      <span class="tape tape-${(index % 3) + 1}" aria-hidden="true"></span>${editControls}</article>`;
  }).join('');
  $('#memory-gallery').innerHTML = `${cards}${!cards ? renderEmptyState() : ''}`;
  const count = visible.length;
  $('#memory-count').textContent = `${count} ${count === 1 ? 'little moment' : 'little moments'}`;
}

async function uploadMemory(file, details = {}) {
  const entry = {
    id: crypto.randomUUID(),
    title: details.title ?? 'A little moment ♡',
    caption: details.caption ?? '',
    memory_date: details.memory_date ?? null,
    category: categories[0],
    position: state.entries.length,
  };
  if (supabase) {
    if (!state.owner) throw new Error('Sign in as the owner before adding shared memories.');
    const extension = file.name.split('.').pop()?.toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
    const storagePath = `${state.owner.id}/${entry.id}.${extension}`;
    const { error: uploadError } = await supabase.storage.from('memory-book').upload(storagePath, file, { contentType: file.type || 'image/jpeg', upsert: false });
    if (uploadError) throw uploadError;
    const { data, error } = await supabase.from('memory_book_entries').insert({
      ...entry,
      owner_id: state.owner.id,
      storage_path: storagePath,
    }).select().single();
    if (error) {
      await supabase.storage.from('memory-book').remove([storagePath]);
      throw error;
    }
    state.entries.push({ ...data, image_url: supabase.storage.from('memory-book').getPublicUrl(storagePath).data.publicUrl });
    return data.id;
  }
  const localEntry = { ...entry, image_blob: file };
  await localRequest('readwrite', (store) => store.add(localEntry));
  state.entries.push(localEntry);
  return entry.id;
}

async function updateMemory(entry, changes) {
  if (supabase) {
    const { error } = await supabase.from('memory_book_entries').update(changes).eq('id', entry.id);
    if (error) throw error;
    Object.assign(entry, changes);
  } else {
    const updated = { ...entry, ...changes };
    await localRequest('readwrite', (store) => store.put(updated));
    Object.assign(entry, changes);
  }
}

async function deleteMemory(entry) {
  if (!window.confirm(`Delete “${entry.title || 'this memory'}” from the scrapbook? This cannot be undone.`)) return;
  if (supabase) {
    const { error } = await supabase.from('memory_book_entries').delete().eq('id', entry.id);
    if (error) throw error;
    const { error: storageError } = await supabase.storage.from('memory-book').remove([entry.storage_path]);
    if (storageError) throw storageError;
  } else {
    await localRequest('readwrite', (store) => store.delete(entry.id));
    if (imageUrls.has(entry.id)) URL.revokeObjectURL(imageUrls.get(entry.id));
    imageUrls.delete(entry.id);
  }
  state.entries = state.entries.filter((item) => item.id !== entry.id);
  renderGallery();
}

async function reorderMemory(entry, direction) {
  const visible = state.entries.slice().sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  const index = visible.findIndex((item) => item.id === entry.id);
  const target = visible[index + direction];
  if (!target) return;
  const currentPosition = entry.position ?? index;
  const targetPosition = target.position ?? index + direction;
  await Promise.all([updateMemory(entry, { position: targetPosition }), updateMemory(target, { position: currentPosition })]);
  renderGallery();
}

function openMemory(index) {
  state.dialogIndex = index;
  renderMemoryDialog();
  $('#memory-dialog').showModal();
}

function renderMemoryDialog() {
  const visible = state.entries;
  if (!visible.length) return;
  const entry = visible[(state.dialogIndex + visible.length) % visible.length];
  const image = imageFor(entry);
  $('#dialog-content').innerHTML = `<img src="${escapeHtml(image)}" alt="A little memory" /><button class="button button-small button-primary" type="button" data-download="${escapeHtml(image)}" data-filename="our-memory">Download photo ↓</button>`;
}

async function downloadImage(url, filename) {
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error('Photo could not be fetched');
    const objectUrl = URL.createObjectURL(await response.blob());
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
  } catch {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}

function findEntry(id) {
  return state.entries.find((entry) => entry.id === id);
}

async function handleMemoryUpload(files) {
  if (!files.length) return;
  if (supabase && !state.owner) {
    $('#owner-panel').hidden = false;
    $('#owner-message').textContent = 'Sign in as the owner to upload shared photos. Visitors can view and download the collection.';
    $('#owner-panel').scrollIntoView({ behavior: 'smooth', block: 'center' });
    return;
  }
  const supportedTypes = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
  const valid = [...files].filter((file) => supportedTypes.has(file.type) && file.size <= 20 * 1024 * 1024);
  if (!valid.length) {
    window.alert('Choose a JPEG, PNG, WebP, or GIF image smaller than 20 MB.');
    return;
  }
  if (valid.length !== files.length) window.alert('Some files were skipped. Images must be 20 MB or smaller.');
  $('#memory-upload').disabled = true;
  try {
    for (const file of valid) await uploadMemory(file);
    renderGallery();
  } catch (error) {
    window.alert(`Could not add that memory: ${error.message}`);
  } finally {
    $('#memory-upload').disabled = false;
    $('#memory-upload').value = '';
  }
}

function setupMemoryBook() {
  $('#memory-upload').addEventListener('change', (event) => handleMemoryUpload(event.target.files));
  $('#owner-toggle').addEventListener('click', () => { $('#owner-panel').hidden = !$('#owner-panel').hidden; });
  $('#owner-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!supabase) return;
    const { data, error } = await supabase.auth.signInWithPassword({ email: $('#owner-email').value, password: $('#owner-password').value });
    $('#owner-message').textContent = error ? `Sign-in failed: ${error.message}` : 'Signed in. Loading owner tools…';
    if (data.user) {
      state.owner = data.user;
      await loadEntries();
      setOwnerUi();
    }
  });
  $('#owner-signout').addEventListener('click', async () => {
    await supabase?.auth.signOut();
    state.owner = null;
    setOwnerUi();
    await loadEntries();
  });
  $('#memory-gallery').addEventListener('click', async (event) => {
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const action = button.dataset.action;
    const entry = findEntry(button.dataset.id);
    if (!entry) return;
    if (action === 'open') {
      openMemory(state.entries.findIndex((item) => item.id === entry.id));
    }
    if (action === 'edit' && isEditable()) {
      $('#edit-id').value = entry.id;
      $('#edit-title').value = entry.title || '';
      $('#edit-caption').value = entry.caption || '';
      $('#edit-date').value = entry.memory_date || '';
      $('#edit-dialog').showModal();
    }
    if (action === 'delete' && isEditable()) {
      try { await deleteMemory(entry); } catch (error) { window.alert(`Could not delete memory: ${error.message}`); }
    }
    if (action === 'move-up' && isEditable()) {
      try { await reorderMemory(entry, -1); } catch (error) { window.alert(`Could not rearrange memories: ${error.message}`); }
    }
  });
  $('#memory-gallery').addEventListener('dragstart', (event) => {
    const card = event.target.closest('.photo-card');
    if (!card || !isEditable()) return;
    event.dataTransfer.setData('text/plain', card.dataset.id);
    event.dataTransfer.effectAllowed = 'move';
  });
  $('#memory-gallery').addEventListener('dragover', (event) => {
    if (event.target.closest('.photo-card')) event.preventDefault();
  });
  $('#memory-gallery').addEventListener('drop', async (event) => {
    const targetCard = event.target.closest('.photo-card');
    const sourceId = event.dataTransfer.getData('text/plain');
    if (!targetCard || !sourceId || !isEditable()) return;
    event.preventDefault();
    const ordered = state.entries.slice().sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
    const source = findEntry(sourceId);
    const target = findEntry(targetCard.dataset.id);
    if (!source || !target || source.id === target.id) return;
    ordered.splice(ordered.indexOf(source), 1);
    ordered.splice(ordered.indexOf(target), 0, source);
    try {
      await Promise.all(ordered.map((entry, index) => updateMemory(entry, { position: index })));
      renderGallery();
    } catch (error) { window.alert(`Could not rearrange memories: ${error.message}`); }
  });
  $('#dialog-close').addEventListener('click', () => $('#memory-dialog').close());
  $('#dialog-prev').addEventListener('click', () => { state.dialogIndex -= 1; renderMemoryDialog(); });
  $('#dialog-next').addEventListener('click', () => { state.dialogIndex += 1; renderMemoryDialog(); });
  $('#memory-dialog').addEventListener('click', (event) => { if (event.target === $('#memory-dialog')) $('#memory-dialog').close(); });
  $('#dialog-content').addEventListener('click', (event) => {
    const button = event.target.closest('[data-download]');
    if (button) downloadImage(button.dataset.download, `${button.dataset.filename}.jpg`);
  });
  $('#edit-close').addEventListener('click', () => $('#edit-dialog').close());
  $('#edit-cancel').addEventListener('click', () => $('#edit-dialog').close());
  $('#edit-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const entry = findEntry($('#edit-id').value);
    if (!entry) return;
    try {
      await updateMemory(entry, {
        title: $('#edit-title').value.trim(),
        caption: $('#edit-caption').value.trim(),
        memory_date: $('#edit-date').value || null,
      });
      $('#edit-dialog').close();
      renderGallery();
    } catch (error) { window.alert(`Could not update memory: ${error.message}`); }
  });
}

const filterStyles = {
  none: 'none', warm: 'sepia(.22) saturate(1.1)', pink: 'saturate(1.14) hue-rotate(326deg)',
  lavender: 'saturate(.88) hue-rotate(18deg)', vintage: 'sepia(.38) contrast(.94) saturate(.8)',
};

const faceEffects = {
  butterfly: [{ icon: '🦋', x: -.55, y: -.06, size: .2 }, { icon: '🦋', x: .55, y: -.06, size: .2 }, { icon: '💜', x: 0, y: -.55, size: .14 }],
  flowers: [{ icon: '🌸', x: -.56, y: -.55, size: .17 }, { icon: '🌼', x: -.28, y: -.64, size: .16 }, { icon: '🌺', x: 0, y: -.67, size: .18 }, { icon: '🌼', x: .28, y: -.64, size: .16 }, { icon: '🌸', x: .56, y: -.55, size: .17 }],
  sparkles: [{ icon: '✨', x: -.55, y: -.45, size: .18 }, { icon: '✨', x: .55, y: -.45, size: .18 }, { icon: '✦', x: -.65, y: .12, size: .13 }, { icon: '✦', x: .65, y: .12, size: .13 }, { icon: '✨', x: 0, y: -.72, size: .16 }],
  hearts: [{ icon: '💖', x: 0, y: .16, size: .28 }, { icon: '💕', x: -.52, y: -.42, size: .18 }, { icon: '💕', x: .52, y: -.42, size: .18 }],
  halo: [{ icon: '😇', x: 0, y: .16, size: .28 }, { icon: '😇', x: 0, y: -.72, size: .16 }, { icon: '✨', x: -.48, y: -.52, size: .13 }, { icon: '✨', x: .48, y: -.52, size: .13 }],
  crown: [{ icon: '👑', x: 0, y: -.68, size: .28 }, { icon: '💎', x: -.55, y: -.35, size: .14 }, { icon: '💎', x: .55, y: -.35, size: .14 }],
  angel: [{ icon: '🪽', x: -.65, y: .08, size: .23 }, { icon: '🪽', x: .65, y: .08, size: .23 }, { icon: '😇', x: 0, y: -.66, size: .16 }],
  rainbow: [{ icon: '🌈', x: 0, y: -.64, size: .28 }, { icon: '☁️', x: -.55, y: -.45, size: .15 }, { icon: '☁️', x: .55, y: -.45, size: .15 }],
  party: [{ icon: '🥳', x: 0, y: .15, size: .31 }, { icon: '🎉', x: -.55, y: -.48, size: .17 }, { icon: '🎊', x: .55, y: -.48, size: .17 }],
  stars: [{ icon: '🌟', x: 0, y: -.67, size: .2 }, { icon: '⭐', x: -.58, y: -.08, size: .15 }, { icon: '⭐', x: .58, y: -.08, size: .15 }, { icon: '✨', x: 0, y: .58, size: .14 }],
};

const animalEffects = new Set(['dog', 'cat', 'elephant', 'bunny', 'bear', 'fox', 'panda', 'tiger', 'unicorn']);
const faceOutlineIndices = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109];

function drawFaceTint(context, outline, width, top, bottom, colors) {
  context.save();
  context.beginPath();
  outline.forEach((point, index) => {
    const px = point.x * width;
    const py = point.y * width;
    if (index === 0) context.moveTo(px, py);
    else context.lineTo(px, py);
  });
  context.closePath();
  context.clip();
  const gradient = context.createLinearGradient(0, top * width, 0, bottom * width);
  gradient.addColorStop(0, colors[0]);
  gradient.addColorStop(.52, colors[1]);
  gradient.addColorStop(1, colors[2]);
  context.globalAlpha = .4;
  context.fillStyle = gradient;
  context.fillRect(-width, top * width, width * 2, (bottom - top) * width);
  context.restore();
}

function drawAnimalEar(context, faceWidth, x, baseY, width, height, outer, inner) {
  context.beginPath();
  context.moveTo((x - width / 2) * faceWidth, baseY * faceWidth);
  context.quadraticCurveTo((x - width * .62) * faceWidth, (baseY - height * .78) * faceWidth, x * faceWidth, (baseY - height) * faceWidth);
  context.quadraticCurveTo((x + width * .62) * faceWidth, (baseY - height * .78) * faceWidth, (x + width / 2) * faceWidth, baseY * faceWidth);
  context.closePath();
  context.fillStyle = outer;
  context.fill();
  context.strokeStyle = 'rgba(63, 42, 37, .45)';
  context.lineWidth = faceWidth * .018;
  context.stroke();
  if (inner) {
    context.beginPath();
    context.moveTo((x - width * .25) * faceWidth, (baseY - height * .08) * faceWidth);
    context.quadraticCurveTo((x - width * .3) * faceWidth, (baseY - height * .7) * faceWidth, x * faceWidth, (baseY - height * .82) * faceWidth);
    context.quadraticCurveTo((x + width * .3) * faceWidth, (baseY - height * .7) * faceWidth, (x + width * .25) * faceWidth, (baseY - height * .08) * faceWidth);
    context.closePath();
    context.fillStyle = inner;
    context.fill();
  }
}

function drawMuzzle(context, width, color) {
  context.fillStyle = color;
  for (const side of [-1, 1]) {
    context.beginPath();
    context.ellipse(side * width * .13, width * .17, width * .19, width * .12, side * -.12, 0, Math.PI * 2);
    context.fill();
  }
}

function drawAnimalNose(context, width, color) {
  context.beginPath();
  context.moveTo(-width * .11, -width * .025);
  context.quadraticCurveTo(-width * .1, -width * .11, 0, -width * .08);
  context.quadraticCurveTo(width * .1, -width * .11, width * .11, -width * .025);
  context.quadraticCurveTo(width * .1, width * .07, 0, width * .095);
  context.quadraticCurveTo(-width * .1, width * .07, -width * .11, -width * .025);
  context.fillStyle = color;
  context.fill();
  context.beginPath();
  context.moveTo(0, width * .09);
  context.quadraticCurveTo(-width * .025, width * .18, -width * .1, width * .19);
  context.moveTo(0, width * .09);
  context.quadraticCurveTo(width * .025, width * .18, width * .1, width * .19);
  context.strokeStyle = '#533d3d';
  context.lineWidth = width * .014;
  context.lineCap = 'round';
  context.stroke();
}

function drawWhiskers(context, width) {
  context.beginPath();
  for (const side of [-1, 1]) {
    context.moveTo(side * width * .1, width * .12);
    context.quadraticCurveTo(side * width * .34, width * .04, side * width * .58, -width * .025);
    context.moveTo(side * width * .1, width * .17);
    context.quadraticCurveTo(side * width * .38, width * .19, side * width * .62, width * .16);
    context.moveTo(side * width * .1, width * .21);
    context.quadraticCurveTo(side * width * .35, width * .34, side * width * .55, width * .35);
  }
  context.strokeStyle = 'rgba(77, 58, 58, .72)';
  context.lineWidth = width * .012;
  context.lineCap = 'round';
  context.stroke();
}

function drawAnimalFace(context, effect, width, forehead, eyes, cheeks, chin, outline) {
  const top = forehead.y - .1;
  const bottom = chin.y + .08;
  const tint = {
    dog: ['#9a6038', '#d59a62', '#f0d7b4'],
    cat: ['#a78d9b', '#e4d7d4', '#f7e7d8'],
    elephant: ['#7f8792', '#a8afb7', '#d4d7db'],
    bunny: ['#d7b7ae', '#f0ded6', '#fff1e8'],
    bear: ['#65432e', '#9d704d', '#d9b590'],
    fox: ['#a83f1d', '#e66c2e', '#f5ae58'],
    panda: ['#d8d5d0', '#f8f6f0', '#fffdf8'],
    tiger: ['#c45317', '#ef862b', '#ffd083'],
    unicorn: ['#bd8fb9', '#efd8ee', '#fff0f8'],
  }[effect];
  drawFaceTint(context, outline, width, top, bottom, tint);

  if (effect === 'elephant') {
    for (const side of [-1, 1]) {
      context.beginPath();
      context.ellipse(side * width * .52, forehead.y * width * .42, width * .27, width * .34, side * -.22, 0, Math.PI * 2);
      context.fillStyle = '#959da7';
      context.fill();
      context.strokeStyle = '#69717b';
      context.lineWidth = width * .025;
      context.stroke();
      context.beginPath();
      context.ellipse(side * width * .52, forehead.y * width * .42, width * .15, width * .23, side * -.22, 0, Math.PI * 2);
      context.fillStyle = '#d9a7ad';
      context.fill();
    }
    context.beginPath();
    context.moveTo(-width * .08, -width * .03);
    context.bezierCurveTo(-width * .08, width * .22, width * .07, width * .38, width * .02, width * .56);
    context.bezierCurveTo(0, width * .68, -width * .18, width * .63, -width * .14, width * .52);
    context.strokeStyle = '#69717b';
    context.lineWidth = width * .18;
    context.lineCap = 'round';
    context.stroke();
    context.strokeStyle = '#c9cbd0';
    context.lineWidth = width * .08;
    context.stroke();
    context.beginPath();
    context.moveTo(-width * .14, -width * .05);
    context.quadraticCurveTo(0, -width * .14, width * .14, -width * .05);
    context.strokeStyle = '#747d87';
    context.lineWidth = width * .025;
    context.stroke();
    return;
  }

  if (effect === 'dog') {
    drawAnimalEar(context, width, -.51, forehead.y + .22, .39, .55, '#7c4930', '#bd815a');
    drawAnimalEar(context, width, .51, forehead.y + .22, .39, .55, '#7c4930', '#bd815a');
    context.globalAlpha = .72;
    for (const cheek of cheeks) {
      context.beginPath();
      context.ellipse(cheek.x * width, cheek.y * width, width * .16, width * .1, 0, 0, Math.PI * 2);
      context.fillStyle = '#f2e3cc';
      context.fill();
    }
    context.globalAlpha = 1;
    for (const eye of eyes) {
      context.beginPath();
      context.ellipse(eye.x * width, eye.y * width, width * .14, width * .09, 0, 0, Math.PI * 2);
      context.fillStyle = 'rgba(103, 59, 39, .5)';
      context.fill();
    }
    drawMuzzle(context, width, '#f2e3cc');
    drawAnimalNose(context, width, '#352b2a');
  } else if (effect === 'cat') {
    drawAnimalEar(context, width, -.46, forehead.y + .18, .38, .48, '#82717a', '#e5a5b2');
    drawAnimalEar(context, width, .46, forehead.y + .18, .38, .48, '#82717a', '#e5a5b2');
    for (const eye of eyes) {
      context.beginPath();
      context.ellipse(eye.x * width, eye.y * width, width * .15, width * .1, 0, 0, Math.PI * 2);
      context.fillStyle = 'rgba(73, 52, 70, .2)';
      context.fill();
    }
    drawAnimalNose(context, width, '#d77f9b');
    drawWhiskers(context, width);
  } else if (effect === 'bunny') {
    for (const side of [-1, 1]) {
      context.save();
      context.translate(side * width * .22, (forehead.y - .36) * width);
      context.rotate(side * -.16);
      context.beginPath();
      context.ellipse(0, -width * .2, width * .14, width * .39, 0, 0, Math.PI * 2);
      context.fillStyle = '#f6e5df';
      context.fill();
      context.beginPath();
      context.ellipse(0, -width * .2, width * .07, width * .28, 0, 0, Math.PI * 2);
      context.fillStyle = '#e99dad';
      context.fill();
      context.restore();
    }
    drawMuzzle(context, width, '#fff4ee');
    drawAnimalNose(context, width, '#e58ca5');
    drawWhiskers(context, width);
  } else if (effect === 'bear') {
    for (const side of [-1, 1]) {
      context.beginPath();
      context.ellipse(side * width * .49, (forehead.y + .08) * width, width * .22, width * .22, 0, 0, Math.PI * 2);
      context.fillStyle = '#79553d';
      context.fill();
      context.beginPath();
      context.ellipse(side * width * .49, (forehead.y + .08) * width, width * .12, width * .13, 0, 0, Math.PI * 2);
      context.fillStyle = '#d7aa83';
      context.fill();
    }
    drawMuzzle(context, width, '#e9d4b8');
    drawAnimalNose(context, width, '#302724');
  } else if (effect === 'fox') {
    drawAnimalEar(context, width, -.48, forehead.y + .12, .43, .52, '#c75224', '#f2bd78');
    drawAnimalEar(context, width, .48, forehead.y + .12, .43, .52, '#c75224', '#f2bd78');
    context.beginPath();
    context.moveTo(-width * .22, (forehead.y + .06) * width);
    context.quadraticCurveTo(0, (forehead.y + .22) * width, width * .2, (forehead.y + .06) * width);
    context.lineTo(width * .12, width * .18);
    context.quadraticCurveTo(0, width * .1, -width * .12, width * .18);
    context.closePath();
    context.fillStyle = 'rgba(255, 247, 224, .92)';
    context.fill();
    for (const cheek of cheeks) {
      context.beginPath();
      context.ellipse(cheek.x * width, cheek.y * width, width * .17, width * .11, 0, 0, Math.PI * 2);
      context.fillStyle = '#fff0d6';
      context.fill();
    }
    drawMuzzle(context, width, '#fff0d6');
    drawAnimalNose(context, width, '#302624');
    context.strokeStyle = 'rgba(122, 42, 22, .85)';
    context.lineWidth = width * .045;
    for (const eye of eyes) {
      context.beginPath();
      context.moveTo(eye.x * width - width * .08, eye.y * width - width * .01);
      context.quadraticCurveTo(eye.x * width, eye.y * width - width * .16, eye.x * width + width * .12, eye.y * width - width * .02);
      context.stroke();
    }
  } else if (effect === 'panda') {
    for (const side of [-1, 1]) {
      context.beginPath();
      context.ellipse(side * width * .49, (forehead.y + .08) * width, width * .22, width * .22, 0, 0, Math.PI * 2);
      context.fillStyle = '#292a2b';
      context.fill();
    }
    for (const eye of eyes) {
      context.save();
      context.translate(eye.x * width, eye.y * width);
      context.rotate(eye.x < 0 ? -.35 : .35);
      context.beginPath();
      context.ellipse(0, 0, width * .18, width * .12, 0, 0, Math.PI * 2);
      context.fillStyle = '#292a2b';
      context.fill();
      context.restore();
    }
    drawMuzzle(context, width, '#fffefa');
    drawAnimalNose(context, width, '#292a2b');
  } else if (effect === 'tiger') {
    drawAnimalEar(context, width, -.49, forehead.y + .16, .32, .35, '#e77a26', '#f2c08a');
    drawAnimalEar(context, width, .49, forehead.y + .16, .32, .35, '#e77a26', '#f2c08a');
    context.strokeStyle = '#392d2b';
    context.lineWidth = width * .055;
    context.lineCap = 'round';
    for (const side of [-1, 1]) {
      context.beginPath();
      context.moveTo(side * width * .4, (forehead.y + .14) * width);
      context.quadraticCurveTo(side * width * .2, (forehead.y + .29) * width, side * width * .12, (forehead.y + .38) * width);
      context.moveTo(side * width * .57, width * .08);
      context.quadraticCurveTo(side * width * .4, width * .2, side * width * .36, width * .32);
      context.stroke();
    }
    context.beginPath();
    context.moveTo(-width * .07, width * .15);
    context.quadraticCurveTo(0, width * .22, width * .07, width * .15);
    context.stroke();
    drawMuzzle(context, width, '#ffe8c8');
    drawAnimalNose(context, width, '#453332');
  } else if (effect === 'unicorn') {
    drawAnimalEar(context, width, -.48, forehead.y + .16, .34, .4, '#e7bfdc', '#f6e4f2');
    drawAnimalEar(context, width, .48, forehead.y + .16, .34, .4, '#e7bfdc', '#f6e4f2');
    context.beginPath();
    context.moveTo(-width * .13, (forehead.y + .1) * width);
    context.quadraticCurveTo(-width * .04, (forehead.y - .28) * width, width * .05, (forehead.y - .64) * width);
    context.quadraticCurveTo(width * .15, (forehead.y - .32) * width, width * .13, (forehead.y + .1) * width);
    context.closePath();
    const horn = context.createLinearGradient(-width * .1, 0, width * .1, 0);
    horn.addColorStop(0, '#f4a8c7');
    horn.addColorStop(.5, '#fff1a7');
    horn.addColorStop(1, '#a9d8e6');
    context.fillStyle = horn;
    context.fill();
    context.strokeStyle = '#ffffff';
    context.lineWidth = width * .018;
    context.stroke();
    drawAnimalNose(context, width, '#d889b4');
  }
}

function getFaceLandmarks(source, slot) {
  const timestamp = Math.max(performance.now(), ...Object.values(state.faceVideoTimes).map((value) => value + 1));
  state.faceVideoTimes[slot] = timestamp;
  return state.faceLandmarker.detectForVideo(source, timestamp).faceLandmarks[0] || null;
}

async function ensureFaceLandmarker() {
  if (state.faceLandmarker) return state.faceLandmarker;
  if (!state.faceLandmarkerPromise) {
    state.faceLandmarkerPromise = (async () => {
      const { FaceLandmarker, FilesetResolver } = await import('@mediapipe/tasks-vision');
      const vision = await FilesetResolver.forVisionTasks('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.4.0/wasm');
      state.faceLandmarker = await FaceLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
        },
        runningMode: 'VIDEO',
        numFaces: 1,
        minFaceDetectionConfidence: .5,
        minFacePresenceConfidence: .5,
        minTrackingConfidence: .5,
      });
      return state.faceLandmarker;
    })().catch((error) => {
      state.faceLandmarkerPromise = null;
      throw error;
    });
  }
  return state.faceLandmarkerPromise;
}

function drawFaceEffect(context, slot, landmarks, x, y, width, height, mirror = false) {
  const effect = $(`#${slot}-effect`).value;
  if (effect === 'none' || !landmarks || landmarks.length < 455) return false;
  const point = (index) => ({
    x: x + (mirror ? 1 - landmarks[index].x : landmarks[index].x) * width,
    y: y + landmarks[index].y * height,
  });
  const nose = point(1);
  const cheekA = point(234);
  const cheekB = point(454);
  const eyeA = point(33);
  const eyeB = point(263);
  const forehead = point(10);
  const faceWidth = Math.hypot(cheekB.x - cheekA.x, cheekB.y - cheekA.y);
  if (faceWidth < 12) return false;
  const eyes = [eyeA, eyeB].sort((a, b) => a.x - b.x);
  const angle = Math.atan2(eyes[1].y - eyes[0].y, eyes[1].x - eyes[0].x);
  const toLocal = (item) => {
    const dx = item.x - nose.x;
    const dy = item.y - nose.y;
    return {
      x: (dx * Math.cos(angle) + dy * Math.sin(angle)) / faceWidth,
      y: (-dx * Math.sin(angle) + dy * Math.cos(angle)) / faceWidth,
    };
  };
  const foreheadLocal = toLocal(forehead);
  const eyeLocals = [toLocal(eyeA), toLocal(eyeB)];
  const cheekLocals = [toLocal(cheekA), toLocal(cheekB)];
  const chinLocal = toLocal(point(152));
  const outline = faceOutlineIndices.map((index) => toLocal(point(index)));

  context.save();
  context.translate(nose.x, nose.y);
  context.rotate(angle);
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.shadowColor = 'rgba(57, 34, 54, .24)';
  context.shadowBlur = Math.max(2, faceWidth * .025);

  if (animalEffects.has(effect)) {
    drawAnimalFace(context, effect, faceWidth, foreheadLocal, eyeLocals, cheekLocals, chinLocal, outline);
  } else if (effect === 'sunglasses') {
    const lensWidth = Math.max(.22, Math.abs(eyeLocals[1].x - eyeLocals[0].x) * .52) * faceWidth;
    const lensHeight = lensWidth * .62;
    context.fillStyle = 'rgba(43, 41, 58, .92)';
    context.strokeStyle = '#f7d88d';
    context.lineWidth = faceWidth * .025;
    for (const eye of eyeLocals) {
      context.beginPath();
      context.roundRect(eye.x * faceWidth - lensWidth / 2, eye.y * faceWidth - lensHeight / 2, lensWidth, lensHeight, lensHeight * .25);
      context.fill();
      context.stroke();
    }
    context.beginPath();
    context.moveTo(eyeLocals[0].x * faceWidth + lensWidth / 2, eyeLocals[0].y * faceWidth);
    context.lineTo(eyeLocals[1].x * faceWidth - lensWidth / 2, eyeLocals[1].y * faceWidth);
    context.stroke();
  } else {
    for (const item of faceEffects[effect] || []) {
      context.font = `${Math.max(14, faceWidth * item.size)}px "Segoe UI Emoji", "Apple Color Emoji", sans-serif`;
      context.fillText(item.icon, item.x * faceWidth, item.y * faceWidth);
    }
  }
  context.restore();
  return true;
}

function renderLiveFaceEffects() {
  for (const slot of ['booth', 'partner']) {
    const videoId = slot === 'booth' ? 'camera-video' : 'partner-video';
    const video = $(`#${videoId}`);
    const canvas = $(`#${slot}-effect-overlay`);
    const context = canvas.getContext('2d');
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    context.clearRect(0, 0, width, height);
    if (video.hidden || !video.videoWidth || !width || !height || $(`#${slot}-effect`).value === 'none') {
      state.faceLandmarks[slot] = null;
      state.faceLastVideoTime[slot] = -1;
      continue;
    }
    const now = performance.now();
    if (state.faceLandmarker && !state.faceLandmarkerBusy && video.readyState >= 2
      && video.currentTime !== state.faceLastVideoTime[slot] && now - state.faceDetectionTimes[slot] > 45) {
      state.faceLandmarkerBusy = true;
      state.faceLastVideoTime[slot] = video.currentTime;
      state.faceDetectionTimes[slot] = now;
      try {
        state.faceLandmarks[slot] = getFaceLandmarks(video, slot);
        $(`#${slot}-face-hint`).textContent = state.faceLandmarks[slot]
          ? 'Face tracking is on — move your head and the effect follows.'
          : 'No face found yet. Look toward the camera.';
      } catch (error) {
        $(`#${slot}-face-hint`).textContent = `Face tracking stopped: ${error.message}`;
      } finally {
        state.faceLandmarkerBusy = false;
      }
    }
    if (!video.videoWidth || !state.faceLandmarks[slot]) continue;
    const scale = Math.min(width / video.videoWidth, height / video.videoHeight);
    const imageWidth = video.videoWidth * scale;
    const imageHeight = video.videoHeight * scale;
    drawFaceEffect(context, slot, state.faceLandmarks[slot], (width - imageWidth) / 2, (height - imageHeight) / 2, imageWidth, imageHeight, true);
  }
  requestAnimationFrame(renderLiveFaceEffects);
}

async function applyFaceEffect(blob, slot) {
  if ($(`#${slot}-effect`).value === 'none') return blob;
  await ensureFaceLandmarker();
  const image = await imageFromBlob(blob);
  const landmarks = getFaceLandmarks(image, slot);
  if (!landmarks) throw new Error('No face was found in that photo. Try a clear photo with the face visible.');
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext('2d');
  context.drawImage(image, 0, 0);
  drawFaceEffect(context, slot, landmarks, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => {
    canvas.toBlob((result) => {
      if (result) resolve(result);
      else reject(new Error('Could not apply the face effect to this photo.'));
    }, 'image/jpeg', 0.96);
  });
}

function updateBoothButtons() {
  $('#share-photo').disabled = !state.boothBlob || Boolean(state.handoffId);
  $('#compose-booth').disabled = !(state.boothBlob && state.partnerBlob);
}

function stopCamera(streamKey) {
  state[streamKey]?.getTracks().forEach((track) => track.stop());
  state[streamKey] = null;
}

function setBoothImage(blob, handoffId = null, sourceBlob = blob) {
  stopCamera('cameraStream');
  state.boothBlob = blob;
  state.boothSourceBlob = sourceBlob;
  state.handoffId = handoffId;
  if (state.boothUrl) URL.revokeObjectURL(state.boothUrl);
  state.boothUrl = URL.createObjectURL(blob);
  $('#booth-preview').src = state.boothUrl;
  $('#booth-preview').hidden = false;
  $('#booth-empty').hidden = true;
  $('#camera-video').hidden = true;
  updateBoothButtons();
}

function setPartnerImage(blob, sourceBlob = blob) {
  stopCamera('partnerCameraStream');
  state.partnerBlob = blob;
  state.partnerSourceBlob = sourceBlob;
  if (state.partnerUrl) URL.revokeObjectURL(state.partnerUrl);
  state.partnerUrl = URL.createObjectURL(blob);
  $('#partner-preview').src = state.partnerUrl;
  $('#partner-preview').hidden = false;
  $('#partner-empty').hidden = true;
  $('#partner-video').hidden = true;
  updateBoothButtons();
}

function filterCss(slot) {
  return filterStyles[$(`#${slot}-filter`).value] || 'none';
}

async function startCamera(slot) {
  if (!navigator.mediaDevices?.getUserMedia) {
    const hint = slot === 'camera' ? $('#booth-hint') : $('#partner-camera-hint');
    hint.textContent = 'This browser cannot access a camera here. Try HTTPS or choose a photo instead.';
    return;
  }
  const isFirst = slot === 'camera';
  const video = $(`#${slot}-video`);
  const effectSlot = isFirst ? 'booth' : 'partner';
  const streamKey = isFirst ? 'cameraStream' : 'partnerCameraStream';
  try {
    state[streamKey]?.getTracks().forEach((track) => track.stop());
    state[streamKey] = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false });
    video.srcObject = state[streamKey];
    video.style.filter = filterCss(isFirst ? 'booth' : 'partner');
    video.hidden = false;
    $(`#${isFirst ? 'booth-preview' : 'partner-preview'}`).hidden = true;
    $(`#${isFirst ? 'booth-empty' : 'partner-empty'}`).hidden = true;
    if ($(`#${effectSlot}-effect`).value !== 'none') {
      $(`#${effectSlot}-face-hint`).textContent = 'Loading face tracking…';
      ensureFaceLandmarker()
        .then(() => { $(`#${effectSlot}-face-hint`).textContent = 'Face tracking is ready. Look toward the camera.'; })
        .catch((error) => { $(`#${effectSlot}-face-hint`).textContent = `Face tracking could not start: ${error.message}`; });
    }
  } catch (error) {
    const message = error.name === 'NotAllowedError'
      ? 'Camera permission was denied. Allow camera access or choose a photo instead.'
      : `Camera unavailable: ${error.message}. Choose a photo instead.`;
    if (isFirst) $('#booth-hint').textContent = message;
    else $('#partner-camera-hint').textContent = message;
  }
}

async function capturePhoto(slot) {
  const isFirst = slot === 'camera';
  const effectSlot = isFirst ? 'booth' : 'partner';
  const video = $(`#${slot}-video`);
  const countdownNode = $(`#${isFirst ? 'booth' : 'partner'}-countdown`);
  const timer = $(`#${isFirst ? 'booth' : 'partner'}-timer`);
  if (video.hidden || !video.videoWidth) {
    if (isFirst) $('#booth-hint').textContent = 'Start this camera first, or choose a photo from your device.';
    else $('#partner-camera-hint').textContent = 'Start this camera first, or choose a photo from your device.';
    return;
  }
  if ($(`#${effectSlot}-effect`).value !== 'none') {
    try {
      await ensureFaceLandmarker();
    } catch (error) {
      $(`#${effectSlot}-face-hint`).textContent = `Face tracking could not start: ${error.message}`;
      return;
    }
  }
  const countdown = Number(timer.value);
  if (countdown) {
    countdownNode.hidden = false;
    for (let value = countdown; value > 0; value -= 1) {
      countdownNode.textContent = value;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    countdownNode.hidden = true;
  }
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const context = canvas.getContext('2d');
  context.filter = filterCss(isFirst ? 'booth' : 'partner');
  context.translate(canvas.width, 0);
  context.scale(-1, 1);
  context.drawImage(video, 0, 0, canvas.width, canvas.height);
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.filter = 'none';
  let sourceBlob;
  let photoBlob;
  try {
    sourceBlob = await canvasToJpegBlob(canvas);
    photoBlob = sourceBlob;
    if ($(`#${effectSlot}-effect`).value !== 'none') {
      const landmarks = getFaceLandmarks(canvas, effectSlot);
      if (!landmarks) {
        $(`#${effectSlot}-face-hint`).textContent = 'No face found. Look toward the camera and try again.';
        return;
      }
      drawFaceEffect(context, effectSlot, landmarks, 0, 0, canvas.width, canvas.height);
      photoBlob = await canvasToJpegBlob(canvas);
    }
  } catch (error) {
    $(`#${effectSlot}-face-hint`).textContent = `Could not apply the face effect: ${error.message}`;
    return;
  }
  const flash = $(`#${isFirst ? 'booth' : 'partner'}-flash`);
  flash.classList.add('flash');
  setTimeout(() => flash.classList.remove('flash'), 320);
  if (isFirst) setBoothImage(photoBlob, null, sourceBlob);
  else setPartnerImage(photoBlob, sourceBlob);
}

function canvasToJpegBlob(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Could not encode this photo.'));
    }, 'image/jpeg', 0.96);
  });
}

function drawCover(context, image, x, y, width, height, filter) {
  const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
  const sourceWidth = width / scale;
  const sourceHeight = height / scale;
  const sourceX = (image.naturalWidth - sourceWidth) / 2;
  const sourceY = (image.naturalHeight - sourceHeight) / 2;
  context.save();
  context.filter = filter;
  context.drawImage(image, sourceX, sourceY, sourceWidth, sourceHeight, x, y, width, height);
  context.restore();
}

function imageFromBlob(blob) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const url = URL.createObjectURL(blob);
    image.onload = () => { URL.revokeObjectURL(url); resolve(image); };
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not read one of the selected photos.')); };
    image.src = url;
  });
}

async function composePhotoBooth() {
  if (!state.boothBlob || !state.partnerBlob) return;
  try {
    const [first, second] = await Promise.all([imageFromBlob(state.boothBlob), imageFromBlob(state.partnerBlob)]);
    const canvas = document.createElement('canvas');
    canvas.width = 1800;
    canvas.height = 1280;
    const context = canvas.getContext('2d');
    context.fillStyle = '#fffdf9';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = '#70596c';
    context.textAlign = 'center';
    context.font = 'italic 54px Georgia, serif';
    context.fillText('Our little photo booth', 900, 88);
    const photoTop = 142;
    const photoHeight = 930;
    const photoWidth = 810;
    drawCover(context, first, 60, photoTop, photoWidth, photoHeight, filterCss('booth'));
    drawCover(context, second, 930, photoTop, photoWidth, photoHeight, filterCss('partner'));
    context.fillStyle = '#a55e7b';
    context.font = '600 27px Arial, sans-serif';
    context.fillText('YOU', 465, 1128);
    context.fillText('HER', 1335, 1128);
    context.fillStyle = '#715a6d';
    context.font = 'italic 38px Georgia, serif';
    context.fillText($('#booth-caption-output').value.trim() || 'our little moment', 900, 1200);
    canvas.toBlob((blob) => {
      if (!blob) return;
      state.combinedBlob = blob;
      if (state.combinedUrl) URL.revokeObjectURL(state.combinedUrl);
      state.combinedUrl = URL.createObjectURL(blob);
      $('#combined-preview').src = state.combinedUrl;
      $('#booth-result').hidden = false;
    }, 'image/jpeg', 0.96);
  } catch (error) {
    window.alert(error.message);
  }
}

function downloadCombinedJpeg() {
  if (!state.combinedUrl) return;
  const link = document.createElement('a');
  link.href = state.combinedUrl;
  link.download = 'our-photo-booth.jpg';
  link.click();
}

async function downloadCombinedPdf() {
  if (!state.combinedBlob) return;
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(state.combinedBlob);
  });
  const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  pdf.addImage(dataUrl, 'JPEG', 0, 0, 297, 210);
  pdf.save('our-photo-booth.pdf');
}

function setupPhotobooth() {
  requestAnimationFrame(renderLiveFaceEffects);
  $('#camera-start').addEventListener('click', () => startCamera('camera'));
  $('#partner-camera-start').addEventListener('click', () => startCamera('partner'));
  $('#capture-photo').addEventListener('click', () => capturePhoto('camera'));
  $('#partner-capture').addEventListener('click', () => capturePhoto('partner'));
  for (const [inputId, slot] of [['booth-file', 'booth'], ['partner-file', 'partner']]) {
    $(`#${inputId}`).addEventListener('change', (event) => {
      const file = event.target.files[0];
      const supportedTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
      if (file && supportedTypes.includes(file.type) && file.size <= 20 * 1024 * 1024) {
        applyFaceEffect(file, slot).then((photo) => {
          if (slot === 'booth') setBoothImage(photo, null, file);
          else setPartnerImage(photo, file);
          if ($(`#${slot}-effect`).value !== 'none') $(`#${slot}-face-hint`).textContent = 'Effect applied to your face and saved with the photo.';
        }).catch((error) => {
          $(`#${slot}-face-hint`).textContent = error.message;
          window.alert(error.message);
        });
      }
      else if (file) window.alert('Choose a JPEG, PNG, WebP, or GIF image smaller than 20 MB.');
      event.target.value = '';
    });
  }
  for (const slot of ['booth', 'partner']) {
    $(`#${slot}-effect`).addEventListener('change', async () => {
      state.faceLandmarks[slot] = null;
      const video = $(`#${slot === 'booth' ? 'camera' : 'partner'}-video`);
      const preview = $(`#${slot}-preview`);
      const source = state[`${slot}SourceBlob`];
      const hint = $(`#${slot}-face-hint`);
      if ($(`#${slot}-effect`).value === 'none') {
        if (video.hidden && source && !preview.hidden) {
          const handoffId = slot === 'booth' ? state.handoffId : null;
          if (slot === 'booth') setBoothImage(source, handoffId, source);
          else setPartnerImage(source, source);
        }
        hint.textContent = 'Choose an effect to track it to your face and save it with the photo.';
        return;
      }
      if (!video.hidden) {
        hint.textContent = 'Loading face tracking…';
        ensureFaceLandmarker()
          .then(() => { hint.textContent = 'Face tracking is ready. Look toward the camera.'; })
          .catch((error) => { hint.textContent = `Face tracking could not start: ${error.message}`; });
        return;
      }
      if (source && !preview.hidden) {
        hint.textContent = 'Finding your face and applying the effect…';
        try {
          const photo = await applyFaceEffect(source, slot);
          if (slot === 'booth') setBoothImage(photo, state.handoffId, source);
          else setPartnerImage(photo, source);
          hint.textContent = 'Effect applied and saved with the photo.';
        } catch (error) {
          hint.textContent = error.message;
          window.alert(error.message);
        }
        return;
      }
      hint.textContent = 'Start the camera or choose a photo to use this effect.';
    });
  }
  for (const [filterId, videoId] of [['booth-filter', 'camera-video'], ['partner-filter', 'partner-video']]) {
    $(`#${filterId}`).addEventListener('change', () => {
      const video = $(`#${videoId}`);
      if (!video.hidden) video.style.filter = filterCss(filterId.startsWith('booth') ? 'booth' : 'partner');
    });
  }
  $('#compose-booth').addEventListener('click', composePhotoBooth);
  $('#download-jpeg').addEventListener('click', downloadCombinedJpeg);
  $('#download-pdf').addEventListener('click', () => downloadCombinedPdf().catch((error) => window.alert(`Could not create PDF: ${error.message}`)));
  $('#share-photo').addEventListener('click', async () => {
    if (!state.boothBlob) return;
    if (!supabase) {
      window.alert('Online handoff needs Supabase setup. See README.md; you can still make a local two-photo strip.');
      return;
    }
    if (!state.owner) {
      $('#owner-panel').hidden = false;
      $('#owner-message').textContent = 'Sign in as the owner to upload the first photo. She can view the link without signing in.';
      $('#owner-panel').scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    try {
      $('#share-photo').disabled = true;
      const type = state.boothBlob.type || 'image/jpeg';
      const extension = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' }[type] || 'jpg';
      const file = new File([state.boothBlob], `photobooth.${extension}`, { type });
      const id = await uploadMemory(file, { title: 'A photo from us', caption: $('#booth-caption').value });
      const link = new URL(window.location.href);
      link.hash = '';
      link.searchParams.delete('memory');
      link.searchParams.set('booth', id);
      state.handoffId = id;
      $('#handoff-banner').innerHTML = `Your photo is online. Send this link to her so she can add her picture later: <a href="${escapeHtml(link.toString())}">${escapeHtml(link.toString())}</a> <button class="button button-small button-outline" id="copy-handoff" type="button">Copy link</button>`;
      $('#handoff-banner').hidden = false;
      try {
        await navigator.clipboard.writeText(link.toString());
        $('#copy-handoff').textContent = 'Copied ✓';
      } catch {
        $('#copy-handoff').textContent = 'Copy link';
      }
      $('#copy-handoff').addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(link.toString());
          $('#copy-handoff').textContent = 'Copied ✓';
        } catch {
          window.prompt('Copy this link and send it to her:', link.toString());
        }
      });
      await loadEntries();
    } catch (error) {
      window.alert(`Could not share photo: ${error.message}`);
    } finally { updateBoothButtons(); }
  });
}

const letterPrompts = [
  ['Open when you miss me', 'Even on the days we are apart, I am carrying a little piece of you with me. Take a breath, look at one of our pictures, and remember that you are loved.'],
  ['Open when you feel sad', 'You do not have to make the hard day disappear. Just let me sit beside you in it. I am here, and I believe in you.'],
  ['Open when you need a smile', 'This is your reminder to take the silliest selfie you can, send it to me, and let us laugh about it later. Your smile is one of my favourite things.'],
  ['Open when you want to know how much I love you', 'More than I can fit into a note, more than one birthday can hold, and in all the quiet little ways I will keep showing you.'],
  ['Open on your birthday', 'Happy birthday, my love. I hope today feels soft, bright, and full of the people and little things that make you happiest. I am so glad you are here.'],
];

function setupLetters() {
  const saved = JSON.parse(localStorage.getItem('little-world-letters') || 'null');
  const letters = letterPrompts.map(([title, text], index) => ({ title, text: saved?.[index] || text }));
  $('#letter-grid').innerHTML = letters.map((letter, index) => `<button class="letter-envelope" data-letter="${index}"><span class="envelope-icon">✉</span><span>${escapeHtml(letter.title)}</span><i>open gently ↗</i></button>`).join('');
  $('#letter-select').innerHTML = letters.map((letter, index) => `<option value="${index}">${escapeHtml(letter.title)}</option>`).join('');
  const updateText = () => { $('#letter-edit').value = letters[Number($('#letter-select').value)].text; };
  $('#letter-select').addEventListener('change', updateText);
  updateText();
  $('#letter-grid').addEventListener('click', (event) => {
    const envelope = event.target.closest('[data-letter]');
    if (!envelope) return;
    const letter = letters[Number(envelope.dataset.letter)];
    $('#letter-dialog-title').textContent = letter.title;
    $('#letter-dialog-copy').textContent = letter.text;
    $('#letter-dialog').showModal();
  });
  $('#letter-close').addEventListener('click', () => $('#letter-dialog').close());
  $('#save-letter').addEventListener('click', () => {
    letters[Number($('#letter-select').value)].text = $('#letter-edit').value.trim();
    localStorage.setItem('little-world-letters', JSON.stringify(letters.map((letter) => letter.text)));
    $('#letter-dialog-copy').textContent = 'Saved on this device.';
    $('#letter-grid').classList.add('saved-flash');
    setTimeout(() => $('#letter-grid').classList.remove('saved-flash'), 500);
  });
  $('#letter-grid')._letters = letters;
}

function setupCake() {
  $('#cake-candles').addEventListener('click', (event) => {
    const candle = event.target.closest('.candle.lit');
    if (!candle) return;
    candle.classList.remove('lit');
    candle.setAttribute('aria-label', 'Candle blown out');
    if (!$('.candle.lit')) {
      $('#wish-message').textContent = $('#birthday-message').value.trim() || 'May every wish you make find its way to you. Happy birthday, my love. ♡';
      makeConfetti();
    } else {
      $('#wish-message').textContent = 'One wish sent up to the stars. ✧';
    }
  });
  $('#save-birthday').addEventListener('click', () => {
    localStorage.setItem('little-world-birthday', $('#birthday-message').value);
    $('#save-birthday').textContent = 'Saved on this device ✓';
  });
  const saved = localStorage.getItem('little-world-birthday');
  if (saved) $('#birthday-message').value = saved;
}

function makeConfetti() {
  const colors = ['#e5a0ae', '#a8bedf', '#d2b7d8', '#e7cc88', '#fff'];
  for (let index = 0; index < 38; index += 1) {
    const piece = document.createElement('i');
    piece.className = 'confetti-piece';
    piece.style.setProperty('--x', `${Math.random() * 100}vw`);
    piece.style.setProperty('--delay', `${Math.random() * 0.8}s`);
    piece.style.setProperty('--confetti', colors[index % colors.length]);
    document.body.append(piece);
    setTimeout(() => piece.remove(), 2800);
  }
}

function formatTime(seconds) {
  if (!Number.isFinite(seconds)) return '0:00';
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
}

function spotifyEmbedDetails(input) {
  let url;
  try { url = new URL(input); } catch { throw new Error('Paste a valid Spotify link.'); }
  const hostname = url.hostname.replace(/^www\./, '');
  if (url.protocol !== 'https:' || hostname !== 'open.spotify.com') {
    throw new Error('Use the full https://open.spotify.com link. Short links cannot be embedded here.');
  }
  const match = url.pathname.match(/^\/(?:intl-[a-z]{2}(?:-[a-z]{2})?\/)?(?:embed\/)?(track|album|playlist|episode|show)\/([A-Za-z0-9]+)/);
  if (!match) throw new Error('That Spotify link is not a track, album, playlist, episode, or show.');
  return {
    src: `https://open.spotify.com/embed/${match[1]}/${match[2]}?utm_source=generator`,
    openUrl: `https://open.spotify.com/${match[1]}/${match[2]}`,
    height: match[1] === 'track' || match[1] === 'episode' ? 152 : 352,
  };
}

function setupPlaylist() {
  const audio = $('#audio-player');
  const spotifyForm = $('#spotify-form');
  const spotifyInput = $('#spotify-url');
  const spotifyEmbed = $('#spotify-embed');
  const spotifyClear = $('#spotify-clear');
  const renderSpotify = (input) => {
    const details = spotifyEmbedDetails(input);
    spotifyEmbed.innerHTML = `<iframe title="Spotify embedded player" src="${details.src}" width="100%" height="${details.height}" allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture" loading="lazy"></iframe><a class="spotify-open-link" href="${details.openUrl}" target="_blank" rel="noopener noreferrer">Open in Spotify <span aria-hidden="true">↗</span></a>`;
    spotifyEmbed.hidden = false;
    spotifyClear.hidden = false;
    $('#spotify-message').textContent = 'Use the player controls. If this track is preview-only, open it in Spotify for full playback.';
  };
  const renderTracks = () => {
    $('#track-list').innerHTML = state.tracks.map((track, index) => `<li class="${index === state.trackIndex ? 'current-track' : ''}"><button data-track="${index}"><span>${String(index + 1).padStart(2, '0')}</span>${escapeHtml(track.name)}</button></li>`).join('');
  };
  const playTrack = (index) => {
    if (!state.tracks.length) return;
    state.trackIndex = (index + state.tracks.length) % state.tracks.length;
    audio.src = state.tracks[state.trackIndex].url;
    $('#track-title').textContent = state.tracks[state.trackIndex].name;
    audio.play().catch(() => {});
    $('#audio-toggle').textContent = 'Ⅱ';
    $('#audio-toggle').setAttribute('aria-label', 'Pause');
    renderTracks();
  };
  $('#audio-upload').addEventListener('change', (event) => {
    [...event.target.files].filter((file) => file.type.startsWith('audio/')).forEach((file) => state.tracks.push({ name: file.name.replace(/\.[^.]+$/, ''), url: URL.createObjectURL(file) }));
    renderTracks();
    event.target.value = '';
    if (state.trackIndex < 0 && state.tracks.length) playTrack(0);
  });
  $('#track-list').addEventListener('click', (event) => {
    const button = event.target.closest('[data-track]');
    if (button) playTrack(Number(button.dataset.track));
  });
  $('#audio-toggle').addEventListener('click', () => {
    if (!audio.src && state.tracks.length) return playTrack(0);
    if (audio.paused) { audio.play(); $('#audio-toggle').textContent = 'Ⅱ'; $('#audio-toggle').setAttribute('aria-label', 'Pause'); }
    else { audio.pause(); $('#audio-toggle').textContent = '▶'; $('#audio-toggle').setAttribute('aria-label', 'Play'); }
  });
  $('#audio-prev').addEventListener('click', () => playTrack(state.trackIndex - 1));
  $('#audio-next').addEventListener('click', () => playTrack(state.trackIndex + 1));
  audio.addEventListener('timeupdate', () => {
    $('#audio-progress').value = audio.duration ? (audio.currentTime / audio.duration) * 100 : 0;
    $('#audio-current').textContent = formatTime(audio.currentTime);
  });
  audio.addEventListener('loadedmetadata', () => { $('#audio-duration').textContent = formatTime(audio.duration); });
  audio.addEventListener('ended', () => playTrack(state.trackIndex + 1));
  $('#audio-progress').addEventListener('input', (event) => { if (audio.duration) audio.currentTime = (event.target.value / 100) * audio.duration; });
  spotifyForm.addEventListener('submit', (event) => {
    event.preventDefault();
    try {
      renderSpotify(spotifyInput.value.trim());
      localStorage.setItem('little-world-spotify-url', spotifyInput.value.trim());
    } catch (error) {
      $('#spotify-message').textContent = error.message;
    }
  });
  spotifyClear.addEventListener('click', () => {
    localStorage.removeItem('little-world-spotify-url');
    spotifyInput.value = '';
    spotifyEmbed.replaceChildren();
    spotifyEmbed.hidden = true;
    spotifyClear.hidden = true;
    $('#spotify-message').textContent = 'Spotify link removed.';
  });
  const savedSpotifyUrl = localStorage.getItem('little-world-spotify-url');
  if (savedSpotifyUrl) {
    spotifyInput.value = savedSpotifyUrl;
    try { renderSpotify(savedSpotifyUrl); }
    catch (error) { $('#spotify-message').textContent = error.message; }
  }
}

const defaultReasons = [
  'Your smile makes ordinary moments feel a little brighter.',
  'Your kindness says so much about the person you are.',
  'Your laugh has a way of lifting my heart.',
  'You make being yourself feel beautiful.',
  'Your thoughtful words stay with me in the best way.',
  'I admire the courage you bring to new challenges.',
  'You meet the world with a lovely mix of strength and softness.',
  'Your curiosity makes every conversation more interesting.',
  'You listen with care, and that means more than you know.',
  'The way you notice little details shows how thoughtful you are.',
  'Your sense of humour brings lightness when it is needed.',
  'You keep growing into yourself, and that is wonderful to witness.',
  'Your compassion makes the people around you feel seen.',
  'You have a way of making kindness feel effortless.',
  'Your determination inspires me to keep trying.',
  'You are allowed to take up space, and I love your presence.',
  'The way your face lights up when excited is precious.',
  'You bring your own lovely perspective to every conversation.',
  'You care deeply, and that is something to treasure.',
  'Your honesty makes it easy to trust your heart.',
  'You can be gentle without ever being weak.',
  'You hold onto hope, even when a day feels uncertain.',
  'Your creativity makes the world feel more colourful.',
  'You make quiet moments feel comfortable.',
  'Your playful side is one of my favourite things.',
  'You have the grace to be kind and the strength to be clear.',
  'Your patience makes room for people to be human.',
  'The way you encourage others shows the goodness in you.',
  'Your dreams deserve every bit of your belief in them.',
  'You have a beautiful way of finding meaning in small things.',
  'You bring warmth into a room just by being there.',
  'Your sincerity is refreshing and rare.',
  'You make care feel like something we can lean on.',
  'Your resilience is quietly remarkable.',
  'You are thoughtful in ways you may not even notice.',
  'Your gentleness makes the world feel less hurried.',
  'You show love in a hundred small, meaningful ways.',
  'You have a strong spirit and a tender heart.',
  'I love how your mind makes connections others might miss.',
  'You make people feel welcome as they are.',
  'Your confidence is lovely, especially when you stand by what matters.',
  'Your ability to keep learning says so much about you.',
  'You bring sweetness without ever needing to try.',
  'Your words can make a tough moment feel less heavy.',
  'You are deserving of care on the days you forget it.',
  'Your energy has a spark that is all your own.',
  'You are brave enough to feel things deeply.',
  'You make authenticity look beautiful.',
  'Your generosity of spirit makes a lasting impression.',
  'You deserve all the good things you give to others.',
  'Your attention makes people feel important.',
  'You can find laughter without making anyone feel small.',
  'Your warmth can be felt even in a short message.',
  'You make love feel tender, steady, and real.',
  'Your independence is something I deeply admire.',
  'You carry yourself with a quiet kind of elegance.',
  'Your smile is lovely even when it is small.',
  'You bring comfort without needing perfect words.',
  'You care about being a good person, and it shows.',
  'Your willingness to be vulnerable is a kind of bravery.',
  'You can make a simple day feel worth remembering.',
  'You remind me that tenderness is a strength.',
  'You are more than enough exactly as you are.',
  'Your heart deserves to be spoken to gently.',
  'The way you pursue what matters to you is beautiful.',
  'Your perspective helps me see things in a new light.',
  'You make ordinary conversations feel worth having.',
  'Your quiet strengths are just as lovely as your bright ones.',
  'You bring a calm that helps my heart rest.',
  'The effort you put into things matters, and I notice that.',
  'You can be both soft and wonderfully bold.',
  'Your individuality is one of your most beautiful qualities.',
  'You choose kindness without needing an audience.',
  'Your affection makes me feel lucky.',
  'The way you make space for joy is wonderful.',
  'Your courage deserves to be celebrated.',
  'You have a lovely talent for making people smile.',
  'You make the words “I love you” feel easy to mean.',
  'Your heart is worth protecting and cherishing.',
  'You are a bright part of my world.',
  'You keep showing up, even when it takes effort.',
  'You make compassion look natural.',
  'Your gentle honesty is a gift.',
  'You deserve to feel cherished every day.',
  'Your hopeful side helps me keep looking forward.',
  'You give people a reason to believe in goodness.',
  'Your presence feels like a deep breath.',
  'You have a special way of turning care into action.',
  'The way you express yourself is uniquely you.',
  'Your softness makes me want to be softer too.',
  'You are lovable in every mood and every season.',
  'Your joy is contagious in the sweetest way.',
  'Your strength makes your tenderness shine even brighter.',
  'You make patience feel like a quiet form of love.',
  'Your heart is one of my favourite places to imagine home.',
  'The world is brighter because you are in it.',
  'You are a beautiful person to keep choosing.',
  'Loving you is a joy I never take for granted.',
  'I love who you are, not just what you do.',
  'There is no one else exactly like you, and that is everything.',
];

const defaultJarNotes = [
  'If today feels heavy, you do not have to carry it alone.',
  'You deserve softness, patience, and a little extra kindness today.',
  'Take one slow breath. You are allowed to begin again.',
  'I am always in your corner.',
  'May you see yourself with the same tenderness I see in you.',
  'You are loved on ordinary days, not only special ones.',
  'Rest is not something you have to earn.',
  'Your feelings are welcome here.',
  'You make the world sweeter simply by being you.',
  'A little reminder for right now: I choose you.',
  'May something small make you smile today.',
  'You do not have to have it all figured out to be wonderful.',
  'There is room for you to take your time.',
  'Your heart deserves gentle words, including your own.',
  'Whatever today holds, it does not change how precious you are.',
  'I believe in you, even when your own belief feels wobbly.',
  'You are allowed to ask for comfort.',
  'The world gets a little brighter when you are being yourself.',
  'Let this be your permission slip to pause.',
  'I hope you feel held by love today.',
  'You make my heart feel grateful.',
  'Keep this close: you are never too much to love.',
  'Your smile is a little sunshine.',
  'I love you on your bold days and your quiet ones.',
  'You deserve all the tenderness you give others.',
  'Here is a tiny reminder: you are doing better than you think.',
  'You can take the next step when you are ready.',
  'I am proud of you for being you.',
  'Let kindness begin with yourself today.',
  'I will keep choosing you, one day at a time.',
];

function setupPersonalSections() {
  const reasonArea = $('#reasons-edit');
  const readSavedList = (key) => {
    try {
      const saved = JSON.parse(localStorage.getItem(key) || '[]');
      return Array.isArray(saved) ? saved.filter((item) => typeof item === 'string' && item.trim()).map((item) => item.trim()) : [];
    } catch { return []; }
  };
  const uniqueItems = (items) => [...new Set(items)];
  let reasons = uniqueItems([...readSavedList('little-world-reasons'), ...defaultReasons]).slice(0, 100);
  reasonArea.value = reasons.join('\n');
  let reasonIndex = 0;
  const showReason = () => {
    const usable = reasons.filter(Boolean);
    $('#reason-number').textContent = String(reasonIndex + 1).padStart(2, '0');
    $('#reason-text').textContent = usable[reasonIndex] || 'Add your own reason in the list below.';
  };
  $('#save-reasons').addEventListener('click', () => {
    reasons = reasonArea.value.split('\n').map((line) => line.trim()).filter(Boolean).slice(0, 100);
    localStorage.setItem('little-world-reasons', JSON.stringify(reasons));
    reasonIndex = 0;
    showReason();
    $('#save-reasons').textContent = `Saved ${reasons.length} reasons ✓`;
  });
  $('#reason-prev').addEventListener('click', () => { reasonIndex = Math.max(0, reasonIndex - 1); showReason(); });
  $('#reason-next').addEventListener('click', () => { reasonIndex = Math.min(99, reasonIndex + 1); showReason(); });
  $('#reason-random').addEventListener('click', () => {
    const available = reasons.filter(Boolean);
    if (!available.length) return showReason();
    reasonIndex = Math.floor(Math.random() * available.length);
    $('#reason-number').textContent = String(reasonIndex + 1).padStart(2, '0');
    $('#reason-text').textContent = available[reasonIndex];
  });
  showReason();

  let notes = uniqueItems([...readSavedList('little-world-jar'), ...defaultJarNotes]);
  $('#jar-edit').value = notes.join('\n');
  $('#save-jar').addEventListener('click', () => {
    notes = $('#jar-edit').value.split('\n').map((line) => line.trim()).filter(Boolean);
    localStorage.setItem('little-world-jar', JSON.stringify(notes));
    $('#save-jar').textContent = `Saved ${notes.length} notes ✓`;
  });
  $('#draw-note').addEventListener('click', () => {
    const choices = notes.length ? notes : ['Add a little message in the notes editor below.'];
    $('#jar-note').textContent = choices[Math.floor(Math.random() * choices.length)];
    $('#draw-note').classList.remove('jar-wiggle');
    requestAnimationFrame(() => $('#draw-note').classList.add('jar-wiggle'));
  });

  const giftDefault = 'Your biggest gift is having someone who will keep choosing you, loving you, and making memories with you.';
  $('#gift-edit').value = localStorage.getItem('little-world-gift') || giftDefault;
  $('#gift-message').textContent = $('#gift-edit').value;
  $('#save-gift').addEventListener('click', () => {
    localStorage.setItem('little-world-gift', $('#gift-edit').value);
    $('#gift-message').textContent = $('#gift-edit').value;
    $('#save-gift').textContent = 'Saved on this device ✓';
  });
  $('#open-gift').addEventListener('click', () => {
    $('#open-gift').classList.add('opened');
    $('#gift-message').hidden = false;
    makeConfetti();
  });
}

async function showSharedMemory() {
  const params = new URLSearchParams(window.location.search);
  const boothId = params.get('booth');
  if (boothId) {
    showSection('photobooth', { updateHistory: false, scroll: false });
    if (!supabase) {
      $('#handoff-banner').textContent = 'This photo link needs the site’s Supabase connection to load. Set it up using README.md.';
      $('#handoff-banner').hidden = false;
      return;
    }
    const { data, error } = await supabase.from('memory_book_entries').select('*').eq('id', boothId).maybeSingle();
    if (error || !data) {
      $('#handoff-banner').textContent = 'This photo link is no longer available. It may have been deleted.';
      $('#handoff-banner').hidden = false;
      return;
    }
    try {
      const imageUrl = supabase.storage.from('memory-book').getPublicUrl(data.storage_path).data.publicUrl;
      const response = await fetch(imageUrl);
      if (!response.ok) throw new Error('Photo could not be downloaded from shared storage.');
      setBoothImage(await response.blob(), boothId);
      $('#booth-caption').value = data.caption || '';
      $('#booth-hint').textContent = 'This shared photo is ready. Add your picture in the second column, then make the strip.';
      $('#handoff-banner').textContent = 'A photo was sent to you. Add yours in the second column whenever you like.';
      $('#handoff-banner').hidden = false;
      $('#photobooth').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (loadError) {
      $('#handoff-banner').textContent = `Could not load the shared photo: ${loadError.message}`;
      $('#handoff-banner').hidden = false;
    }
    return;
  }

  const id = params.get('memory');
  if (!id || !supabase) return;
  const { data, error } = await supabase.from('memory_book_entries').select('*').eq('id', id).maybeSingle();
  if (error || !data) {
    $('#share-content').innerHTML = '<p class="eyebrow">A little memory from us ♡</p><h2>This photo link is not available.</h2><p>It may have been removed or the shared gallery is not configured.</p>';
  } else {
    const image = supabase.storage.from('memory-book').getPublicUrl(data.storage_path).data.publicUrl;
    $('#share-content').innerHTML = `<p class="eyebrow">A little memory from us ♡</p><img src="${escapeHtml(image)}" alt="A little memory" /><button class="button button-primary" type="button" data-download="${escapeHtml(image)}" data-filename="our-memory">Download our picture ↓</button><a class="share-gallery-link" href="${window.location.pathname}#memory-book">Visit the Memory Book</a>`;
  }
  $('#share-content').onclick = (event) => {
    const button = event.target.closest('[data-download]');
    if (button) downloadImage(button.dataset.download, `${button.dataset.filename}.jpg`);
  };
  $('#share-dialog').showModal();
}

function setupNavigation() {
  $('#enter-world').addEventListener('click', () => {
    $('#welcome-screen').classList.add('welcome-hidden');
    sessionStorage.setItem('little-world-entered', 'true');
  });
  if (sessionStorage.getItem('little-world-entered')) $('#welcome-screen').classList.add('welcome-hidden');
  $('#menu-toggle').addEventListener('click', () => {
    const expanded = $('#menu-toggle').getAttribute('aria-expanded') === 'true';
    $('#menu-toggle').setAttribute('aria-expanded', String(!expanded));
    $('#menu-toggle').setAttribute('aria-label', expanded ? 'Open navigation' : 'Close navigation');
    $('#main-nav').classList.toggle('nav-open', !expanded);
  });
  document.addEventListener('click', (event) => {
    const link = event.target.closest('a[href^="#"]');
    if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const target = document.getElementById(decodeURIComponent(link.hash.slice(1)));
    const section = target && (target.matches('main > section') ? target : target.closest('main > section'));
    if (!section) return;
    event.preventDefault();
    showSection(section.id);
  });
  window.addEventListener('popstate', () => showSectionFromLocation());
  showSectionFromLocation();
  $('#share-close').addEventListener('click', () => $('#share-dialog').close());
  $('#share-dialog').addEventListener('click', (event) => { if (event.target === $('#share-dialog')) $('#share-dialog').close(); });
}

function showSection(sectionId, { updateHistory = true, scroll = true } = {}) {
  const target = document.getElementById(sectionId);
  const section = target && (target.matches('main > section') ? target : target.closest('main > section'));
  if (!section) return;
  document.querySelectorAll('main > section').forEach((view) => {
    const active = view === section;
    view.hidden = !active;
    view.classList.toggle('view-active', active);
  });
  $$('#main-nav a').forEach((link) => {
    const linkTarget = document.getElementById(decodeURIComponent(link.hash.slice(1)));
    const linkSection = linkTarget && (linkTarget.matches('main > section') ? linkTarget : linkTarget.closest('main > section'));
    if (linkSection === section) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  $('#main-nav').classList.remove('nav-open');
  $('#menu-toggle').setAttribute('aria-expanded', 'false');
  $('#menu-toggle').setAttribute('aria-label', 'Open navigation');
  if (updateHistory && window.location.hash !== `#${section.id}`) {
    window.history.pushState(null, '', `${window.location.pathname}${window.location.search}#${section.id}`);
  }
  if (scroll) window.scrollTo({ top: 0, behavior: 'smooth' });
}

function showSectionFromLocation() {
  const initialSection = new URLSearchParams(window.location.search).has('booth')
    ? 'photobooth'
    : decodeURIComponent(window.location.hash.slice(1)) || 'home';
  showSection(initialSection, { updateHistory: false, scroll: false });
}

async function init() {
  window.addEventListener('pagehide', () => {
    stopCamera('cameraStream');
    stopCamera('partnerCameraStream');
  });
  setupNavigation();
  setupMemoryBook();
  setupPhotobooth();
  setupLetters();
  setupCake();
  setupPlaylist();
  setupPersonalSections();
  if (supabase) {
    const { data } = await supabase.auth.getSession();
    state.owner = data.session?.user || null;
    supabase.auth.onAuthStateChange((_event, session) => {
      state.owner = session?.user || null;
      setOwnerUi();
      loadEntries();
    });
    setOwnerUi();
  } else {
    $('#owner-toggle').hidden = true;
  }
  await loadEntries();
  await showSharedMemory();
}

init().catch((error) => {
  console.error(error);
  setCloudStatus('Some features could not start', 'error');
});