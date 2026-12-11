import './Balances.css';
import { useState, useEffect } from 'react';
import axios from 'axios';

const Balances = () => {
  const [debts, setDebts] = useState([]);
  const [showModal, setShowModal] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [currentItemIndex, setCurrentItemIndex] = useState(null);

  const [newItem, setNewItem] = useState({
    type: '',
    amount: '',
    dueDate: '',
    paymentSchedule: ''
  });

  // Base URL from environment variable
  const BASE_URL = process.env.REACT_APP_SERVER_HOSTNAME;

  const fetchData = async () => {
    const token = localStorage.getItem('token');
    if (token) {
      try {
        const responseDebts = await axios.get(`${BASE_URL}/api/debts`, {
          headers: { Authorization: `Bearer ${token}` }
        });
        setDebts(responseDebts.data);
      } catch (error) {
        console.error("Error fetching updated data:", error);
      }
    }
  };

  useEffect(() => {
    fetchData();
  }, []); 

  const formatCurrency = (value) => {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(value);
  };

  const handleAddOrEditItem = () => {
    const token = localStorage.getItem('token');
    const route = `${BASE_URL}/api/debts`;
  
    // Validation for required fields
    if (!newItem.type || !newItem.amount || !newItem.paymentSchedule || !newItem.totalPayments || !newItem.dueDate) {
      alert("Please fill out all required fields before submitting.");
      return; 
    }
  
    if (token) {
      const headers = {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json'
      };
  
      if (isEditing) {
        const id = debts[currentItemIndex]._id;
  
        newItem.totalPayments = newItem.totalPayments || debts[currentItemIndex].dueDates.length;
  
        axios.put(`${route}/${id}`, newItem, { headers })
          .then(response => {
            const updatedDebts = [...debts];
            updatedDebts[currentItemIndex] = response.data;
            setDebts(updatedDebts);
            fetchData(); 
          })
          .catch(err => console.error("Error updating item:", err));
      } else {
        newItem.totalPayments = newItem.totalPayments || 1;
  
        axios.post(route, newItem, { headers })
          .then(response => {
            setDebts([...debts, response.data]);
            fetchData();
          })
          .catch(err => console.error("Error adding item:", err));
      }
      resetForm();
    } else {
      console.error("Please log in.");
    }
  };

  const handleDeleteItem = (index) => {
    const token = localStorage.getItem('token');
    const id = debts[index]._id;

    if (token) {
      const headers = {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json'
      };

      axios.delete(`${BASE_URL}/api/debts/${id}`, { headers })
        .then(() => {
          setDebts(debts.filter(debt => debt._id !== id));
        })
        .catch(err => console.error("Error deleting item:", err));
    } else {
      console.error("No token found. Please log in.");
    }
  };

  const handleEditItem = (index) => {
    setNewItem({
      ...debts[index],
      amount: debts[index].amount.toFixed(2), 
    });
    setCurrentItemIndex(index);
    setIsEditing(true);
    setShowModal(true);
  };

  const resetForm = () => {
    setNewItem({ 
      type: '', 
      amount: '', 
      dueDate: '', 
      paymentSchedule: '', 
      totalPayments: '' 
    });
    setShowModal(false);
    setIsEditing(false);
  };


  const handleTogglePaid = async (debtId, dateIndex) => {
    const token = localStorage.getItem('token');
    if (!token) {
      console.error("No token found. Please log in.");
      return;
    }
  
    const dueDate = debts.find(debt => debt._id === debtId)?.dueDates[dateIndex];
    if (!dueDate) {
      alert('Due date not found.');
      return;
    }
  
    try {
      const headers = {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json',
      };
  
      const response = await axios.put(
        `${BASE_URL}/api/debts/${debtId}/dueDates/${dateIndex}`,
        { isUndo: dueDate.isPaid },
        { headers }
      );
  
      console.log('Debt updated successfully:', response.data);
      fetchData();
    } catch (error) {
      console.error('Error updating due date status:', error);
    }
  };

  return (
    <main className="Home">
      <div className="container">
        <section className="debt-section">
          <h1>Debt Management</h1>
          <p>View and manage your debts below:</p>
          {debts.length > 0 ? (
            debts.map((debt, index) => (
              <div key={index} className="debt-item">
                <div className="debt-header">
                  <strong>{debt.type}</strong> - {formatCurrency(debt.amount)}
                </div>
                <div className="debt-details">
                  <p>
                    <strong>Payment Schedule:</strong> {debt.paymentSchedule}
                  </p>
                  <p>
                    <strong>Payment Amount:</strong> {debt.paymentAmount ? formatCurrency(debt.paymentAmount) : 'N/A'}
                  </p>
                  <p>
                    <strong>Remaining Due Dates:</strong>
                  </p>
                  {debt.dueDates && debt.dueDates.length > 0 ? (
                    <ul className="due-dates-list">
                      {debt.dueDates.map((dueDate, i) => (
                          <li key={i} style={{ textDecoration: dueDate.isPaid ? 'line-through' : 'none' }}>
                              {new Date(dueDate.date).toLocaleDateString('en-US', {
                                  month: 'long',
                                  day: 'numeric',
                                  year: 'numeric',
                              })}
                              <input
                                  type="checkbox"
                                  checked={dueDate.isPaid}
                                  onChange={() => handleTogglePaid(debt._id, i)}
                              />
                              <label>{dueDate.isPaid ? 'Paid' : 'Unpaid'}</label>
                          </li>
                      ))}
                    </ul>
                  ) : (
                    <p>No due dates available.</p>
                  )}
                </div>
                <div className="debt-actions">
                  <button className="edit-button" onClick={() => handleEditItem(index)}>Edit</button>
                  <button className="delete-button" onClick={() => handleDeleteItem(index)}>Delete</button>
                </div>
              </div>
            ))
          ) : (
            <p>No debts added yet.</p>
          )}
          <div className="add-debt">
            <button
              className="add-more-button"
              onClick={() => setShowModal(true)}
            >
              Add More Debt
            </button>
          </div>
        </section>
      </div>
      {showModal && (
        <div className="modal">
          <div className="modal-content">
            <h2>{isEditing ? 'Edit Debt' : 'Add New Debt'}</h2>
            <label>
              Debt Type:
              <input
                type="text"
                value={newItem.type}
                onChange={(e) => setNewItem({ ...newItem, type: e.target.value })}
                placeholder="e.g., Car Loan"
              />
            </label>
            <label>
              Amount:
              <input
                type="number"
                value={newItem.amount}
                onChange={(e) => setNewItem({ ...newItem, amount: e.target.value })}
                placeholder="e.g., 5000"
              />
            </label>
            <>
                <label>
                  Payment Schedule:
                  <select
                    value={newItem.paymentSchedule}
                    onChange={(e) => setNewItem({ ...newItem, paymentSchedule: e.target.value })}
                  >
                    <option value="">Select Schedule</option>
                    <option value="Bi-weekly">Bi-weekly</option>
                    <option value="Monthly">Monthly</option>
                    <option value="Annually">Annually</option>
                  </select>
                </label>
                <label>
                  Total Payments:
                  <input
                    type="number"
                    value={newItem.totalPayments}
                    onChange={(e) => setNewItem({ ...newItem, totalPayments: e.target.value })}
                    placeholder="e.g., 20"
                  />
                </label>
                <label>
                  First Due Date:
                  <input
                    type="date"
                    value={newItem.dueDate}
                    onChange={(e) => setNewItem({ ...newItem, dueDate: e.target.value })}
                  />
                </label>
            </>
            <div className="modal-buttons">
              <button onClick={handleAddOrEditItem}>{isEditing ? 'Save Changes' : 'Add'}</button>
              <button onClick={resetForm}>Cancel</button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
};

export default Balances;