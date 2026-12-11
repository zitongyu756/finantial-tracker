import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { monthKey as toMonthKey, monthIndex } from '../utils/date';
import {
  listBudgetSpaces, createBudgetSpace, updateBudgetSpace, archiveBudgetSpace, restoreBudgetSpace, deleteBudgetSpace,
} from '../utils/budgetSpaceApi';

// The active budget space, shared by the dashboard, the transactions page and the forms.
//
// The active id lives in memory only: a fresh session or login always starts on the Personal
// Budget (the provider is re-created on login/logout, see App.jsx). The Personal Budget is found by
// its `isDefault` flag, never by name.
const BudgetSpaceContext = createContext(null);

export function BudgetSpaceProvider({ children }) {
  const [spaces, setSpaces] = useState([]); // active and archived
  const [activeId, setActiveId] = useState(null); // null until the list has loaded
  const [error, setError] = useState('');

  // The month shown for the Personal Budget (default: this month). Like the active budget, it lives in memory
  // only, so a new session starts on the current month. Future months cannot be selected.
  const [selected, setSelected] = useState(() => { const d = new Date(); return { year: d.getFullYear(), month: d.getMonth() }; });
  const now = new Date();
  const isCurrentMonth = monthIndex(selected.year, selected.month) >= monthIndex(now.getFullYear(), now.getMonth());
  const prevMonth = useCallback(() => setSelected((s) => (s.month === 0 ? { year: s.year - 1, month: 11 } : { ...s, month: s.month - 1 })), []);
  const nextMonth = useCallback(() => setSelected((s) => {
    const t = new Date();
    if (monthIndex(s.year, s.month) >= monthIndex(t.getFullYear(), t.getMonth())) return s;
    return s.month === 11 ? { year: s.year + 1, month: 0 } : { ...s, month: s.month + 1 };
  }), []);
  const thisMonth = useCallback(() => { const t = new Date(); setSelected({ year: t.getFullYear(), month: t.getMonth() }); }, []);

  const refresh = useCallback(async () => {
    const list = await listBudgetSpaces();
    setSpaces(list);
    return list;
  }, []);

  useEffect(() => {
    let cancelled = false;
    listBudgetSpaces()
      .then((list) => {
        if (cancelled) return;
        setSpaces(list);
        setActiveId((current) => current || list.find((s) => s.isDefault)?.id || null); // start on Personal
      })
      .catch((e) => !cancelled && setError(e.message));
    return () => { cancelled = true; };
  }, []);

  const personal = useMemo(() => spaces.find((s) => s.isDefault) || null, [spaces]);
  const activeSpace = useMemo(() => spaces.find((s) => s.id === activeId) || null, [spaces, activeId]);
  const activeSpaces = useMemo(() => spaces.filter((s) => s.status === 'active'), [spaces]);
  const archivedSpaces = useMemo(() => spaces.filter((s) => s.status === 'archived'), [spaces]);

  const switchTo = useCallback((id) => setActiveId(id), []);

  // After a change, fall back to the Personal Budget if the viewed budget no longer exists.
  const settle = useCallback((list, removedId) => {
    const home = list.find((s) => s.isDefault)?.id || null;
    setActiveId((current) => (current === removedId ? home : current));
  }, []);

  const actions = useMemo(() => ({
    async create(fields) {
      const space = await createBudgetSpace(fields);
      await refresh();
      setActiveId(space.id); // switch to the new budget
      return space;
    },
    async rename(id, fields) {
      const space = await updateBudgetSpace(id, fields);
      await refresh();
      return space;
    },
    async archive(id) {
      await archiveBudgetSpace(id);
      settle(await refresh(), id); // viewing it? go back to Personal
    },
    async restore(id) {
      await restoreBudgetSpace(id);
      await refresh();
    },
    async remove(id) {
      await deleteBudgetSpace(id);
      settle(await refresh(), id);
    },
  }), [refresh, settle]);

  const value = useMemo(() => ({
    spaces, activeSpaces, archivedSpaces, personal, activeSpace, activeId, error,
    readOnly: !!activeSpace && activeSpace.status === 'archived',
    selectedMonth: selected,
    monthDate: new Date(selected.year, selected.month, 1),
    monthKey: toMonthKey(selected.year, selected.month),
    isCurrentMonth, prevMonth, nextMonth, thisMonth,
    ready: !!activeSpace,
    switchTo, refresh, ...actions,
  }), [spaces, activeSpaces, archivedSpaces, personal, activeSpace, activeId, error, switchTo, refresh, actions, selected, isCurrentMonth, prevMonth, nextMonth, thisMonth]);

  return <BudgetSpaceContext.Provider value={value}>{children}</BudgetSpaceContext.Provider>;
}

export function useBudgetSpace() {
  const ctx = useContext(BudgetSpaceContext);
  if (!ctx) throw new Error('useBudgetSpace must be used inside <BudgetSpaceProvider>');
  return ctx;
}
