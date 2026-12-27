import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext.jsx';
import Shell from './components/Shell.jsx';
import AppRoutes from './routes/AppRoutes.jsx';
import './styles.css';

ReactDOM.createRoot(document.getElementById('root')).render(<React.StrictMode><BrowserRouter><AuthProvider><Shell><AppRoutes /></Shell></AuthProvider></BrowserRouter></React.StrictMode>);
