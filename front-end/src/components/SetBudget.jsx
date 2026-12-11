import React, { useState } from 'react';
import './SetBudget.css';
import CategoryDropdown from './categoryDropdown';
import { buildBudgetPayload, saveBudgetLimits } from '../utils/budgetApi';
import { useBudgetSpace } from '../context/BudgetSpaceContext';

function SetBudget({ onSetBudget, onClose }) {
    const { activeId, activeSpace } = useBudgetSpace(); // the limit is saved to the budget being viewed
    const [monthlyLimit, setMonthlyLimit] = useState('');
    const [categories, setCategories] = useState([{ name: '', limit: '' }]);
    const [error, setError] = useState('');
    const [saving, setSaving] = useState(false);

    const handleAddCategory = () => {
        setCategories([...categories, { name: '', limit: '' }]);
    };

    const handleCategoryChange = (index, field, value) => {
        setCategories((prev) =>
            prev.map((cat, i) => (i === index ? { ...cat, [field]: value } : cat))
        );
    };

    const handleSubmit = async () => {
        setError('');

        let payload;
        try {
            payload = buildBudgetPayload(monthlyLimit, categories, { budgetSpaceId: activeId });
        } catch (validationError) {
            setError(validationError.message);
            return;
        }

        setSaving(true);
        try {
            await saveBudgetLimits(payload);
            // Hand the saved budget to the parent (one object) and close the modal.
            onSetBudget({ monthlyLimit: payload.monthlyLimit, categories: payload.categories });
            onClose();
        } catch (saveError) {
            // Keep the modal open so the user can retry.
            setError(saveError.message);
            setSaving(false);
        }
    };

    return (
        <div className="modal">
            <div className="modal-content">
                <h2>Set Budget</h2>
                <label>
                    {activeSpace?.type === 'project' ? 'Total Budget:' : 'Monthly Limit:'}
                    <input
                        type="number"
                        value={monthlyLimit}
                        onChange={(e) => setMonthlyLimit(e.target.value)}
                    />
                </label>
                <div>
                    <h3>Sublimits:</h3>
                    {categories.map((category, index) => (
                        <div key={index} className="category-input">
                            <CategoryDropdown
                                selectedCategory={category.name}
                                onChange={(value) => handleCategoryChange(index, 'name', value)}
                                allowCustom={true}
                            />
                            <input
                                type="number"
                                placeholder="Limit"
                                value={category.limit}
                                onChange={(e) =>
                                    handleCategoryChange(index, 'limit', e.target.value)
                                }
                            />
                        </div>
                    ))}
                    <button onClick={handleAddCategory}>Add Category</button>
                </div>
                {error && <p className="budget-error" role="alert">{error}</p>}
                <button className="button" onClick={handleSubmit} disabled={saving}>
                    {saving ? 'Saving...' : 'Save'}
                </button>
                <button className="button cancel-button" onClick={onClose}>
                    Cancel
                </button>
            </div>
        </div>
    );
}

export default SetBudget;
