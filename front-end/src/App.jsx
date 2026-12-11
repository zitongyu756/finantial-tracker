import React, { useState } from 'react';
import {
  BrowserRouter as Router,
  Routes,
  Route,
  Navigate,
  useLocation,
} from 'react-router-dom';
import Home from './pages/home';
import LoginPage from './pages/loginPage';
import Registration from './pages/registration';
import RecurringPayments from './pages/RecurringPayments';
import Me from './pages/me';
import Transactions from './pages/Transactions';
import BottomNav from './components/bottomNav';
import ProtectedRoute from './components/ProtectedRoute';
import { BudgetSpaceProvider } from './context/BudgetSpaceContext';

function App() {
  const [authToken, setAuthToken] = useState(localStorage.getItem('token'));

  const handleLogin = (token) => {
    localStorage.setItem('token', token); // Save token in local storage
    setAuthToken(token);
  };

  const handleLogout = () => {
    localStorage.removeItem('token'); // Remove token
    setAuthToken(null);
  };

  return (
    <Router>
      <AppContent
        authToken={authToken}
        handleLogin={handleLogin}
        handleLogout={handleLogout}
      />
    </Router>
  );
}

function AppContent({ authToken, handleLogin, handleLogout }) {
  const location = useLocation();
  if (authToken) {
    return (
      <BudgetSpaceProvider key={authToken}>
        <AppRoutes authToken={authToken} handleLogin={handleLogin} handleLogout={handleLogout} location={location} />
      </BudgetSpaceProvider>
    );
  }
  return <AppRoutes authToken={authToken} handleLogin={handleLogin} handleLogout={handleLogout} location={location} />;
}

function AppRoutes({ authToken, handleLogin, handleLogout, location }) {
  // Keyed by the login token: logging in or out starts a fresh session on the Personal Budget.
  return (
    <>
      {/* Removed global header */}
      <Routes>
        {!authToken ? (
          <>
            <Route
              path="/login"
              element={<LoginPage onLogin={handleLogin} />}
            />
            <Route path="/register" element={<Registration />} />
            <Route path="*" element={<Navigate to="/login" />} />
          </>
        ) : (
          <>
            <Route
              element={
                <ProtectedRoute
                  isLoggedIn={!!authToken}
                  handleLogout={handleLogout}
                />
              }
            >
              <Route path="/" element={<Home onLogout={handleLogout} />} />
              {/* Goals page is hidden for now (pages/Goal.jsx, its API and data are kept); old links go home */}
              <Route path="/goal" element={<Navigate to="/" replace />} />
              <Route path="/transactions" element={<Transactions />} />
              {/* Old URL kept so bookmarks still work */}
              <Route
                path="/recurringPayments"
                element={<Navigate to="/balances" replace />}
              />
              <Route path="/me" element={<Me />} />
              <Route path="/balances" element={<RecurringPayments />} />
              {/* Removed the /charts route */}
              <Route path="*" element={<Navigate to="/" />} />
            </Route>
          </>
        )}
      </Routes>
      {authToken && location.pathname !== '/login' && <BottomNav />}
      {/* Show bottom nav when logged in */}
    </>
  );
}

export default App;
