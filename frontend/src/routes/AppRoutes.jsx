import { Navigate, Route, Routes } from 'react-router-dom';
import MatchCentre from '../pages/MatchCentre.jsx';
import AuthPage from '../pages/AuthPage.jsx';
export default function AppRoutes() {
  return <Routes><Route path="/" element={<MatchCentre />} /><Route path="/login" element={<AuthPage mode="login" />} /><Route path="/signup" element={<AuthPage mode="signup" />} /><Route path="*" element={<Navigate to="/" replace />} /></Routes>;
}
