import React from 'react';
import { NavLink } from 'react-router-dom';
import './bottomNav.css';

function BottomNav() {
  return (
    <nav className="bottom-nav">
      <NavLink to="/" className="nav-item" activeclassname="active">
        <img src="./home.png" alt="Home" />
        <span>Home</span>
      </NavLink>
      <NavLink to="/balances" className="nav-item" activeclassname="active">
        <img src="./bank.png" alt="Fixed Expenses" />
        <span>Fixed Expenses</span>
      </NavLink>
    </nav>
  );
}

export default BottomNav;
