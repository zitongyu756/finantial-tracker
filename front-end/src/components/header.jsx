import React, { useEffect, useRef, useState } from 'react';
import './header.css';
import './BudgetSpaces.css';
import { useBudgetSpace } from '../context/BudgetSpaceContext';
import NewBudgetModal from './NewBudgetModal';
import ManageBudgetsModal from './ManageBudgetsModal';

function Header() {
    const { activeSpaces, activeSpace, switchTo, monthDate } = useBudgetSpace();
    const [menuOpen, setMenuOpen] = useState(false);
    const [showNew, setShowNew] = useState(false);
    const [showManage, setShowManage] = useState(false);
    const menuRef = useRef(null);

    // The Personal Budget shows the month selected with the month selector; other budgets show today's month.
    const currentMonth = (activeSpace?.isDefault ? monthDate : new Date()).toLocaleString('default', { month: 'long' });
    // A project is not tied to a month, so it does not show one.
    const title = activeSpace?.type === 'project' ? 'Project' : currentMonth;

    // Close the menu on an outside click.
    useEffect(() => {
        if (!menuOpen) return undefined;
        const close = (e) => { if (menuRef.current && !menuRef.current.contains(e.target)) setMenuOpen(false); };
        document.addEventListener('mousedown', close);
        return () => document.removeEventListener('mousedown', close);
    }, [menuOpen]);

    return (
        <div className="header-container">
            <h1 className="header-month">{title}</h1>
            <div className="header-title">
                <p className="header-budget" ref={menuRef}>
                    <span className="budget-selector">
                        <button
                            type="button"
                            className="budget-switch-btn"
                            aria-haspopup="listbox"
                            aria-expanded={menuOpen}
                            data-testid="budget-selector"
                            onClick={() => setMenuOpen((open) => !open)}
                        >
                            {activeSpace ? activeSpace.name : 'Loading…'} ▾
                        </button>
                        {menuOpen && (
                            <ul className="budget-selector-menu" role="listbox" data-testid="budget-menu">
                                {activeSpaces.map((space) => (
                                    <li
                                        key={space.id}
                                        role="option"
                                        aria-selected={space.id === activeSpace?.id}
                                        className={space.id === activeSpace?.id ? 'active' : ''}
                                        data-testid="budget-option"
                                        onClick={() => { switchTo(space.id); setMenuOpen(false); }}
                                    >
                                        {space.name}
                                        {!space.isDefault && <span className="budget-type-tag">{space.type === 'project' ? 'Project' : 'Monthly'}</span>}
                                    </li>
                                ))}
                                <li className="menu-divider" aria-hidden="true" />
                                <li data-testid="new-budget-action" onClick={() => { setMenuOpen(false); setShowNew(true); }}>+ New Budget</li>
                                <li data-testid="manage-budgets-action" onClick={() => { setMenuOpen(false); setShowManage(true); }}>Manage Budgets</li>
                            </ul>
                        )}
                    </span>
                </p>
            </div>
            {showNew && <NewBudgetModal onClose={() => setShowNew(false)} />}
            {showManage && <ManageBudgetsModal onClose={() => setShowManage(false)} />}
        </div>
    );
}

export default Header;
