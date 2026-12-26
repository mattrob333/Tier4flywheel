import { StrictMode, Suspense, lazy } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Routes, Route } from 'react-router-dom'
import './index.css'
import App from './App.jsx'
import AuditPage from './pages/AuditPage.jsx'

const AdminClerkLayout = lazy(() => import('./components/AdminClerkLayout.jsx'))
const AdminHomePage = lazy(() => import('./pages/AdminHomePage.jsx'))
const AdminAuditPage = lazy(() => import('./pages/AdminAuditPage.jsx'))
const AdminAuditsPage = lazy(() => import('./pages/AdminAuditsPage.jsx'))
const AdminSeoAuditPage = lazy(() => import('./pages/AdminSeoAuditPage.jsx'))

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter>
      <Suspense fallback={null}>
        <Routes>
          <Route path="/" element={<App />} />
          <Route path="/audit" element={<AuditPage />} />
          <Route path="/admin" element={<AdminClerkLayout />}>
            <Route index element={<AdminHomePage />} />
            <Route path="audit" element={<AdminAuditPage />} />
            <Route path="audits" element={<AdminAuditsPage />} />
            <Route path="seo-audit" element={<AdminSeoAuditPage />} />
          </Route>
        </Routes>
      </Suspense>
    </BrowserRouter>
  </StrictMode>,
)
