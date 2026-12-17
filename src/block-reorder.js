import { Extension } from '@tiptap/core';
import { Fragment } from '@tiptap/pm/model';
import { TextSelection, NodeSelection } from '@tiptap/pm/state';

export function getTopLevelBlocks(doc) {
  const blocks = [];
  let offset = 0;
  for (let index = 0; index < doc.childCount; index++) {
    const node = doc.child(index);
    const pos = offset;
    const end = pos + node.nodeSize;
    blocks.push({ index, pos, end, node });
    offset = end;
  }
  return blocks;
}

export function getActiveBlockIndex(state) {
  const { $from } = state.selection;
  if ($from.depth >= 1) return $from.index(0);
  const pos = $from.pos;
  const blocks = getTopLevelBlocks(state.doc);
  for (const block of blocks) {
    if (pos >= block.pos && pos < block.end) return block.index;
  }
  return Math.max(0, blocks.length - 1);
}

// For a heading at `index`, include every following top-level block up to (but not
// including) the next heading of equal or higher rank (level <= heading.level).
export function getSectionRange(doc, index) {
  if (index < 0 || index >= doc.childCount) return null;
  const first = doc.child(index);
  if (first.type.name !== 'heading') return { startIndex: index, endIndex: index };
  const rank = Number(first.attrs?.level) || 1;
  let endIndex = index;
  for (let i = index + 1; i < doc.childCount; i++) {
    const next = doc.child(i);
    if (next.type.name === 'heading' && (Number(next.attrs?.level) || 1) <= rank) break;
    endIndex = i;
  }
  return { startIndex: index, endIndex };
}

export function computeStepTarget(doc, index, direction, mode = 'block') {
  const range = mode === 'section' ? getSectionRange(doc, index) : { startIndex: index, endIndex: index };
  if (!range) return null;
  const { startIndex, endIndex } = range;
  if (direction < 0) {
    if (startIndex <= 0) return null;
    if (mode === 'section' && doc.child(startIndex).type.name === 'heading') {
      const rank = Number(doc.child(startIndex).attrs?.level) || 1;
      for (let i = startIndex - 1; i >= 0; i--) {
        const prev = doc.child(i);
        if (prev.type.name === 'heading') {
          const prevRank = Number(prev.attrs?.level) || 1;
          if (prevRank < rank) break;
          if (prevRank === rank) return { range, targetIndex: i };
        }
      }
    }
    return { range, targetIndex: startIndex - 1 };
  }
  if (endIndex >= doc.childCount - 1) return null;
  if (mode === 'section' && doc.child(startIndex).type.name === 'heading') {
    const rank = Number(doc.child(startIndex).attrs?.level) || 1;
    const after = doc.child(endIndex + 1);
    if (after.type.name === 'heading' && (Number(after.attrs?.level) || 1) >= rank) {
      const nextSection = getSectionRange(doc, endIndex + 1);
      return { range, targetIndex: nextSection.endIndex + 1 };
    }
  }
  return { range, targetIndex: endIndex + 2 };
}

// Moves top-level children [startIndex..endIndex] (inclusive) to gap `targetIndex`
// (0..doc.childCount in the pre-move document) in a single undoable transaction,
// preserving exact Node objects and sourceId attributes.
export function moveTopLevelRange(editor, startIndex, endIndex, targetIndex) {
  const { state, view } = editor;
  const { doc } = state;
  if (startIndex < 0 || endIndex >= doc.childCount || startIndex > endIndex) return false;
  if (targetIndex < 0 || targetIndex > doc.childCount) return false;
  if (targetIndex >= startIndex && targetIndex <= endIndex + 1) return false;

  const blocks = getTopLevelBlocks(doc);
  const fromPos = blocks[startIndex].pos;
  const toPos = blocks[endIndex].end;
  const movedNodes = [];
  for (let i = startIndex; i <= endIndex; i++) movedNodes.push(blocks[i].node);
  const fragment = Fragment.fromArray(movedNodes);
  const insertPos = targetIndex < blocks.length ? blocks[targetIndex].pos : doc.content.size;

  const tr = state.tr;
  let newStartPos;
  if (targetIndex > endIndex) {
    tr.insert(insertPos, fragment);
    tr.delete(fromPos, toPos);
    newStartPos = insertPos - (toPos - fromPos);
  } else {
    tr.delete(fromPos, toPos);
    tr.insert(insertPos, fragment);
    newStartPos = insertPos;
  }

  const movedFirst = tr.doc.nodeAt(newStartPos);
  if (movedFirst) {
    if (movedFirst.isAtom) {
      tr.setSelection(NodeSelection.create(tr.doc, newStartPos));
    } else {
      tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(newStartPos + 1, tr.doc.content.size))));
    }
  }
  tr.scrollIntoView();
  view.dispatch(tr);
  return true;
}

export function moveBlockOrSection(editor, index, direction, mode = 'block') {
  const step = computeStepTarget(editor.state.doc, index, direction, mode);
  if (!step) return false;
  return moveTopLevelRange(editor, step.range.startIndex, step.range.endIndex, step.targetIndex);
}

export const BlockReorder = Extension.create({
  name: 'blockReorder',
  addOptions() {
    return {
      isSectionMode: () => false,
    };
  },
  addKeyboardShortcuts() {
    const move = (direction, forceSection = false) => () => {
      const index = getActiveBlockIndex(this.editor.state);
      const node = this.editor.state.doc.child(index);
      const useSection = node?.type.name === 'heading' && (forceSection || this.options.isSectionMode());
      return moveBlockOrSection(this.editor, index, direction, useSection ? 'section' : 'block');
    };
    return {
      'Alt-ArrowUp': move(-1, false),
      'Alt-ArrowDown': move(1, false),
      'Alt-Shift-ArrowUp': move(-1, true),
      'Alt-Shift-ArrowDown': move(1, true),
    };
  },
});

export function attachBlockHandles({ editor, container, scrollArea, onStateChange }) {
  const doc = container.ownerDocument;
  const win = doc.defaultView;
  let sectionMode = false;
  let hoveredIndex = null;
  let dragState = null;
  let scrollRaf = null;

  const handleBar = doc.createElement('div');
  handleBar.className = 'block-handle-bar';
  handleBar.setAttribute('role', 'toolbar');
  handleBar.setAttribute('aria-label', 'Reorder block');
  handleBar.hidden = true;

  const dragBtn = doc.createElement('button');
  dragBtn.type = 'button';
  dragBtn.className = 'block-handle-btn drag-handle';
  dragBtn.setAttribute('aria-label', 'Drag to reorder block');
  dragBtn.title = 'Drag to reorder block (Escape to cancel)';
  dragBtn.textContent = '⋮⋮';

  const upBtn = doc.createElement('button');
  upBtn.type = 'button';
  upBtn.className = 'block-handle-btn block-move-up';
  upBtn.setAttribute('aria-label', 'Move block up');
  upBtn.title = 'Move up (Alt+↑)';
  upBtn.textContent = '↑';

  const downBtn = doc.createElement('button');
  downBtn.type = 'button';
  downBtn.className = 'block-handle-btn block-move-down';
  downBtn.setAttribute('aria-label', 'Move block down');
  downBtn.title = 'Move down (Alt+↓)';
  downBtn.textContent = '↓';

  const sectionBtn = doc.createElement('button');
  sectionBtn.type = 'button';
  sectionBtn.className = 'block-handle-btn block-section-toggle';
  sectionBtn.setAttribute('aria-pressed', 'false');
  sectionBtn.textContent = 'Move section';
  sectionBtn.title = 'Include heading contents up to next equal or higher heading';
  sectionBtn.hidden = true;

  handleBar.append(dragBtn, upBtn, downBtn, sectionBtn);

  const indicator = doc.createElement('div');
  indicator.className = 'block-drop-indicator';
  indicator.setAttribute('aria-hidden', 'true');
  indicator.hidden = true;

  container.classList.add('has-block-handles');
  container.append(handleBar, indicator);

  function getProseDom() {
    return editor.view.dom;
  }

  function getBlockElements() {
    return Array.from(getProseDom().children);
  }

  function currentIndex() {
    const count = editor.state.doc.childCount;
    if (count === 0) return -1;
    if (hoveredIndex !== null && hoveredIndex >= 0 && hoveredIndex < count) return hoveredIndex;
    return Math.min(getActiveBlockIndex(editor.state), count - 1);
  }

  function getBlockInfo(index) {
    if (index < 0 || index >= editor.state.doc.childCount) return null;
    const node = editor.state.doc.child(index);
    const isHeading = node.type.name === 'heading';
    const mode = isHeading && sectionMode ? 'section' : 'block';
    const canUp = Boolean(computeStepTarget(editor.state.doc, index, -1, mode));
    const canDown = Boolean(computeStepTarget(editor.state.doc, index, 1, mode));
    return { index, node, isHeading, mode, canUp, canDown };
  }

  function syncHandleBar() {
    const index = currentIndex();
    const info = getBlockInfo(index);
    if (!info || !editor.isEditable) {
      handleBar.hidden = true;
      onStateChange?.({ index: -1, isHeading: false, sectionMode, canUp: false, canDown: false });
      return;
    }
    const elements = getBlockElements();
    const blockEl = elements[index];
    if (blockEl) {
      const containerRect = container.getBoundingClientRect();
      const blockRect = blockEl.getBoundingClientRect();
      handleBar.style.top = `${Math.max(0, blockRect.top - containerRect.top)}px`;
      handleBar.hidden = false;
    }
    sectionBtn.hidden = !info.isHeading;
    sectionBtn.setAttribute('aria-pressed', String(info.isHeading && sectionMode));
    sectionBtn.classList.toggle('active', info.isHeading && sectionMode);
    dragBtn.setAttribute('aria-label', info.mode === 'section' ? 'Drag to reorder section' : 'Drag to reorder block');
    upBtn.disabled = !info.canUp;
    downBtn.disabled = !info.canDown;
    upBtn.setAttribute('aria-label', info.mode === 'section' ? 'Move section up' : 'Move block up');
    downBtn.setAttribute('aria-label', info.mode === 'section' ? 'Move section down' : 'Move block down');
    onStateChange?.({ index, isHeading: info.isHeading, sectionMode: info.isHeading && sectionMode, canUp: info.canUp, canDown: info.canDown });
  }

  function setSectionMode(next) {
    sectionMode = Boolean(next);
    syncHandleBar();
  }

  function moveActive(direction, forceMode = null) {
    const index = currentIndex();
    const info = getBlockInfo(index);
    if (!info || !editor.isEditable) return false;
    const mode = forceMode || info.mode;
    const moved = moveBlockOrSection(editor, index, direction, mode);
    if (moved) {
      hoveredIndex = getActiveBlockIndex(editor.state);
      syncHandleBar();
    }
    return moved;
  }

  function clearDragHighlights() {
    for (const el of getBlockElements()) el.classList.remove('is-dragging-block');
  }

  function stopAutoScroll() {
    if (scrollRaf !== null) {
      win.cancelAnimationFrame(scrollRaf);
      scrollRaf = null;
    }
  }

  function computeDropTarget(clientY) {
    const elements = getBlockElements();
    if (!elements.length) return { targetIndex: 0, indicatorY: 0 };
    const containerRect = container.getBoundingClientRect();
    for (let i = 0; i < elements.length; i++) {
      const rect = elements[i].getBoundingClientRect();
      const mid = rect.top + rect.height / 2;
      if (clientY < mid) {
        return { targetIndex: i, indicatorY: rect.top - containerRect.top };
      }
    }
    const lastRect = elements[elements.length - 1].getBoundingClientRect();
    return { targetIndex: elements.length, indicatorY: lastRect.bottom - containerRect.top };
  }

  function updateDrag(clientY) {
    if (!dragState) return;
    dragState.clientY = clientY;
    const { targetIndex, indicatorY } = computeDropTarget(clientY);
    dragState.targetIndex = targetIndex;
    const { startIndex, endIndex } = dragState.range;
    const isNoop = targetIndex >= startIndex && targetIndex <= endIndex + 1;
    indicator.hidden = isNoop;
    indicator.style.top = `${Math.max(0, indicatorY)}px`;
  }

  function runAutoScroll() {
    if (!dragState || !scrollArea) { scrollRaf = null; return; }
    const rect = scrollArea.getBoundingClientRect();
    const edge = 48;
    let delta = 0;
    if (dragState.clientY < rect.top + edge) {
      delta = -Math.ceil(((rect.top + edge - dragState.clientY) / edge) * 14);
    } else if (dragState.clientY > rect.bottom - edge) {
      delta = Math.ceil(((dragState.clientY - (rect.bottom - edge)) / edge) * 14);
    }
    if (delta !== 0) {
      scrollArea.scrollTop += delta;
      updateDrag(dragState.clientY);
      scrollRaf = win.requestAnimationFrame(runAutoScroll);
    } else {
      scrollRaf = null;
    }
  }

  function cancelDrag() {
    if (!dragState) return false;
    stopAutoScroll();
    clearDragHighlights();
    indicator.hidden = true;
    container.classList.remove('is-reordering');
    dragState = null;
    syncHandleBar();
    return true;
  }

  function finishDrag() {
    if (!dragState) return;
    const { range, targetIndex } = dragState;
    stopAutoScroll();
    clearDragHighlights();
    indicator.hidden = true;
    container.classList.remove('is-reordering');
    dragState = null;
    if (targetIndex !== null) {
      const moved = moveTopLevelRange(editor, range.startIndex, range.endIndex, targetIndex);
      if (moved) hoveredIndex = getActiveBlockIndex(editor.state);
    }
    syncHandleBar();
  }

  function startDrag(event) {
    if (!editor.isEditable || event.button > 0) return;
    const index = currentIndex();
    const info = getBlockInfo(index);
    if (!info) return;
    event.preventDefault();
    const range = info.mode === 'section' ? getSectionRange(editor.state.doc, index) : { startIndex: index, endIndex: index };
    dragState = { range, targetIndex: null, clientY: event.clientY ?? 0 };
    container.classList.add('is-reordering');
    const elements = getBlockElements();
    for (let i = range.startIndex; i <= range.endIndex; i++) elements[i]?.classList.add('is-dragging-block');
    updateDrag(dragState.clientY);
  }

  const onPointerMove = (event) => {
    if (!dragState) return;
    updateDrag(event.clientY);
    if (scrollArea && scrollRaf === null) scrollRaf = win.requestAnimationFrame(runAutoScroll);
  };
  const onPointerUp = () => { if (dragState) finishDrag(); };
  const onKeyDown = (event) => {
    if (event.key === 'Escape' && dragState) {
      event.preventDefault();
      event.stopPropagation();
      cancelDrag();
    }
  };
  const onContainerMouseMove = (event) => {
    if (dragState || !editor.isEditable) return;
    if (event.target.closest?.('.block-handle-bar')) return;
    const elements = getBlockElements();
    let found = null;
    for (let i = 0; i < elements.length; i++) {
      if (elements[i].contains(event.target)) { found = i; break; }
    }
    if (found !== null && found !== hoveredIndex) {
      hoveredIndex = found;
      syncHandleBar();
    }
  };

  handleBar.addEventListener('mousedown', (event) => event.preventDefault());
  dragBtn.addEventListener('pointerdown', startDrag);
  upBtn.addEventListener('click', () => moveActive(-1));
  downBtn.addEventListener('click', () => moveActive(1));
  sectionBtn.addEventListener('click', () => setSectionMode(!sectionMode));
  container.addEventListener('mousemove', onContainerMouseMove);
  win.addEventListener('pointermove', onPointerMove);
  win.addEventListener('pointerup', onPointerUp);
  win.addEventListener('pointercancel', cancelDrag);
  doc.addEventListener('keydown', onKeyDown, true);

  const onUpdate = () => { hoveredIndex = null; syncHandleBar(); };
  editor.on('selectionUpdate', onUpdate);
  editor.on('update', onUpdate);
  syncHandleBar();

  return {
    isSectionMode: () => sectionMode,
    setSectionMode,
    moveActive,
    isDragging: () => Boolean(dragState),
    cancelDrag,
    sync: syncHandleBar,
    destroy() {
      cancelDrag();
      editor.off('selectionUpdate', onUpdate);
      editor.off('update', onUpdate);
      container.removeEventListener('mousemove', onContainerMouseMove);
      win.removeEventListener('pointermove', onPointerMove);
      win.removeEventListener('pointerup', onPointerUp);
      win.removeEventListener('pointercancel', cancelDrag);
      doc.removeEventListener('keydown', onKeyDown, true);
      handleBar.remove();
      indicator.remove();
      container.classList.remove('has-block-handles', 'is-reordering');
    },
  };
}
