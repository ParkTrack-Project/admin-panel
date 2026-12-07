import { useCallback, useState } from 'react';
import type { PxPoint } from '@/types';
import { sameVertex, vertexIndex } from './keyboardGeometry';

type Snapshot = { points: PxPoint[]; selection: number };
type History = { current: Snapshot; undo: Snapshot[]; redo: Snapshot[] };
const emptyHistory = (): History => ({ current: { points: [], selection: 0 }, undo: [], redo: [] });

function commit(state: History, points: PxPoint[], selection: number): History {
  const current = { points, selection: vertexIndex(selection, Math.min(4, points.length + 1)) };
  if (state.current.points.length === points.length && points.every((point, index) => sameVertex(point, state.current.points[index]))) {
    return state.current.selection === current.selection ? state : { ...state, current: { ...state.current, selection: current.selection } };
  }
  return { current, undo: [...state.undo.slice(-79), state.current], redo: [] };
}

/** Local history for the creation wizard; frame and map each own a draft. */
export function useVertexDraft() {
  const [history, setHistory] = useState(emptyHistory);
  const select = useCallback((index: number) => setHistory(state => ({
    ...state, current: { ...state.current, selection: vertexIndex(index, Math.min(4, state.current.points.length + 1)) }
  })), []);
  const setVertex = useCallback((index: number, point: PxPoint) => setHistory(state => {
    const { points } = state.current;
    if (!Number.isInteger(index) || index < 0 || index > points.length || index >= 4) return state;
    const next = index === points.length ? [...points, point] : points.map((value, i) => i === index ? point : value);
    return commit(state, next, index === points.length ? index + 1 : index);
  }), []);
  const append = useCallback((point: PxPoint) => setHistory(state => {
    const { points } = state.current;
    return points.length >= 4 ? state : commit(state, [...points, point], points.length + 1);
  }), []);
  const replace = useCallback((points: PxPoint[]) => setHistory(state => commit(state, points.slice(0, 4), state.current.selection)), []);
  const removeLast = useCallback(() => setHistory(state => commit(state, state.current.points.slice(0, -1),
    Math.max(0, state.current.points.length - 1))), []);
  const undo = useCallback(() => setHistory(state => {
    const previous = state.undo.at(-1);
    return previous ? { current: previous, undo: state.undo.slice(0, -1), redo: [...state.redo, state.current] } : state;
  }), []);
  const redo = useCallback(() => setHistory(state => {
    const next = state.redo.at(-1);
    return next ? { current: next, undo: [...state.undo, state.current], redo: state.redo.slice(0, -1) } : state;
  }), []);
  const reset = useCallback(() => setHistory(emptyHistory()), []);
  return { points: history.current.points, selectedIndex: history.current.selection,
    canUndo: !!history.undo.length, canRedo: !!history.redo.length,
    select, setVertex, append, replace, removeLast, undo, redo, reset };
}
