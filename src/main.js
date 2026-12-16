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

function updateBoothButtons() {
  $('#share-photo').disabled = !state.boothBlob || Boolean(state.handoffId);
  $('#compose-booth').disabled = !(state.boothBlob && state.partnerBlob);
}

function stopCamera(streamKey) {
  state[streamKey]?.getTracks().forEach((track) => track.stop());
  state[streamKey] = null;
}

function setBoothImage(blob, handoffId = null) {
  stopCamera('cameraStream');
  state.boothBlob = blob;
  state.handoffId = handoffId;
  if (state.boothUrl) URL.revokeObjectURL(state.boothUrl);
  state.boothUrl = URL.createObjectURL(blob);
  $('#booth-preview').src = state.boothUrl;
  $('#booth-preview').hidden = false;
  $('#booth-empty').hidden = true;
  $('#camera-video').hidden = true;
  updateBoothButtons();
}

function setPartnerImage(blob) {
  stopCamera('partnerCameraStream');
  state.partnerBlob = blob;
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
  const streamKey = isFirst ? 'cameraStream' : 'partnerCameraStream';
  try {
    state[streamKey]?.getTracks().forEach((track) => track.stop());
    state[streamKey] = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false });
    video.srcObject = state[streamKey];
    video.hidden = false;
    $(`#${isFirst ? 'booth-preview' : 'partner-preview'}`).hidden = true;
    $(`#${isFirst ? 'booth-empty' : 'partner-empty'}`).hidden = true;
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
  const video = $(`#${slot}-video`);
  const countdownNode = $(`#${isFirst ? 'booth' : 'partner'}-countdown`);
  const timer = $(`#${isFirst ? 'booth' : 'partner'}-timer`);
  if (video.hidden || !video.videoWidth) {
    if (isFirst) $('#booth-hint').textContent = 'Start this camera first, or choose a photo from your device.';
    else $('#partner-camera-hint').textContent = 'Start this camera first, or choose a photo from your device.';
    return;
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
  const flash = $(`#${isFirst ? 'booth' : 'partner'}-flash`);
  flash.classList.add('flash');
  setTimeout(() => flash.classList.remove('flash'), 320);
  canvas.toBlob((blob) => {
    if (!blob) return;
    if (isFirst) setBoothImage(blob);
    else setPartnerImage(blob);
  }, 'image/jpeg', 0.96);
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
  $('#camera-start').addEventListener('click', () => startCamera('camera'));
  $('#partner-camera-start').addEventListener('click', () => startCamera('partner'));
  $('#capture-photo').addEventListener('click', () => capturePhoto('camera'));
  $('#partner-capture').addEventListener('click', () => capturePhoto('partner'));
  for (const [inputId, setter] of [['booth-file', setBoothImage], ['partner-file', setPartnerImage]]) {
    $(`#${inputId}`).addEventListener('change', (event) => {
      const file = event.target.files[0];
      const supportedTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
      if (file && supportedTypes.includes(file.type) && file.size <= 20 * 1024 * 1024) setter(file);
      else if (file) window.alert('Choose a JPEG, PNG, WebP, or GIF image smaller than 20 MB.');
      event.target.value = '';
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