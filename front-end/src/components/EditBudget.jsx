import React, { useState, useEffect } from 'react';
import './EditBudget.css';
import CategoryDropdown from './categoryDropdown';
import { buildBudgetPayload, saveBudgetLimits } from '../utils/budgetApi';
import { useBudgetSpace } from '../context/BudgetSpaceContext';
 
// fix refresh bug
function EditBudget({ currentBudget, onUpdateBudget, onClose }) {
  const { activeId, activeSpace } = useBudgetSpace(); // the limit is saved to the budget being viewed
  const [monthlyLimit, setMonthlyLimit] = useState('');
  const [categories, setCategories] = useState([]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
 
  useEffect(() => {
    if (currentBudget) {
      setMonthlyLimit(currentBudget.monthlyLimit || '');
      // copy the rows so editing the form never mutates the parent's data
      setCategories((currentBudget.categories || []).map((cat) => ({ ...cat })));
    }
  }, [currentBudget]);
 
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
      // 0 is allowed when editing: it clears the budget.
      payload = buildBudgetPayload(monthlyLimit, categories, { allowZero: true, budgetSpaceId: activeId });
    } catch (validationError) {
      setError(validationError.message);
      return;
    }

    setSaving(true);
    try {
      await saveBudgetLimits(payload);
      onUpdateBudget({
        monthlyLimit: payload.monthlyLimit,
        categories: payload.categories,
      });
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
        <h2>Edit Budget</h2>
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
          <button className="add-category-button" onClick={handleAddCategory}>
            Add Category
          </button>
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
 
export default EditBudget;
 
 