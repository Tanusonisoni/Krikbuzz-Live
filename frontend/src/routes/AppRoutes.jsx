import { Navigate, Route, Routes } from 'react-router-dom';
import MatchCentre from '../pages/MatchCentre.jsx';
import MatchesPage from '../pages/MatchesPage.jsx';
import FanChatPage from '../pages/FanChatPage.jsx';
import AskMatchPage from '../pages/AskMatchPage.jsx';
import AuthPage from '../pages/AuthPage.jsx';
import AdminPage from '../pages/AdminPage.jsx';
export default function AppRoutes() {
  return <Routes>
    <Route path="/" element={<MatchCentre />} />
    <Route path="/matches" element={<MatchesPage />} />
    <Route path="/chat" element={<FanChatPage />} />
    <Route path="/ask-match" element={<AskMatchPage />} />
    <Route path="/matches/:matchId/chat" element={<FanChatPage />} />
    <Route path="/matches/:matchId/ask" element={<AskMatchPage />} />
    <Route path="/matches/:matchId" element={<MatchCentre />} />
    <Route path="/admin" element={<AdminPage />} />
    <Route path="/login" element={<AuthPage mode="login" />} />
    <Route path="/signup" element={<AuthPage mode="signup" />} />
    <Route path="*" element={<Navigate to="/" replace />} />
  </Routes>;
}
