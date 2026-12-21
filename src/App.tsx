/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useState } from 'react';
import type {
  AdminSection,
  AuthUser,
  EnquiryReceipt,
  PublicCompanySettings,
} from '../types.ts';
import { apiRequest, setAuthToken } from './lib/api.ts';
import { UserPanel } from './components/UserPanel.tsx';
import { DocumentSubmissionPage } from './components/DocumentSubmissionPage.tsx';
import { AdminAuth } from './components/AdminAuth.tsx';
import { AdminPanel } from './components/AdminPanel.tsx';

type RouteView = 'user' | 'documents' | 'admin';

const INITIAL_SETTINGS: PublicCompanySettings = {
  company_name: 'Total Tax Hub',
  company_phone: '0123456789',
  company_email: 'totaltaxhub@example.com',
  whatsapp_number: '0123456789',
  whatsapp_digits: '910123456789',
  employees_can_record_payment: true,
};

function parseRouteFromLocation(): {
  view: RouteView;
  adminSection: AdminSection;
  refCode: string | null;
} {
  const path = window.location.pathname;
  const params = new URLSearchParams(window.location.search);
  const refCode = params.get('ref');

  if (path.startsWith('/submit-documents')) {
    return { view: 'documents', adminSection: 'all', refCode };
  }
  if (path.startsWith('/admin/settings')) {
    return { view: 'admin', adminSection: 'settings', refCode: null };
  }
  if (path.startsWith('/admin/not-paid')) {
    return { view: 'admin', adminSection: 'not_paid', refCode: null };
  }
  if (path.startsWith('/admin/paid')) {
    return { view: 'admin', adminSection: 'paid', refCode: null };
  }
  if (path.startsWith('/admin')) {
    return { view: 'admin', adminSection: 'all', refCode: null };
  }
  return { view: 'user', adminSection: 'all', refCode: null };
}

function adminPathForSection(section: AdminSection): string {
  switch (section) {
    case 'not_paid':
      return '/admin/not-paid';
    case 'paid':
      return '/admin/paid';
    case 'settings':
      return '/admin/settings';
    default:
      return '/admin';
  }
}

export default function App() {
  const initial = parseRouteFromLocation();
  const [view, setView] = useState<RouteView>(initial.view);
  const [adminSection, setAdminSection] = useState<AdminSection>(initial.adminSection);
  const [settings, setSettings] = useState<PublicCompanySettings>(INITIAL_SETTINGS);
  const [receipt, setReceipt] = useState<EnquiryReceipt | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [restoringSession, setRestoringSession] = useState(initial.view === 'admin');

  const refreshPublicSettings = useCallback(async () => {
    try {
      const data = await apiRequest<PublicCompanySettings>('/api/public/settings');
      setSettings(data);
    } catch {
      // Keep current loaded settings if transient fetch fails
    }
  }, []);

  useEffect(() => {
    refreshPublicSettings();
  }, [refreshPublicSettings]);

  // Restore server-backed session cookie when reloading /admin routes.
  useEffect(() => {
    if (view !== 'admin' || user) {
      setRestoringSession(false);
      return;
    }
    let active = true;
    setRestoringSession(true);
    apiRequest<{ user: AuthUser }>('/api/auth/me')
      .then((res) => {
        if (!active) return;
        setUser(res.user);
      })
      .catch(() => {
        if (!active) return;
        setAuthToken(null);
      })
      .finally(() => {
        if (active) setRestoringSession(false);
      });
    return () => {
      active = false;
    };
  }, [view, user]);

  // Keep browser document title synced with dynamic company name
  useEffect(() => {
    if (view === 'admin') {
      document.title = `${settings.company_name} Admin`;
    } else if (view === 'documents') {
      document.title = `Send Documents — ${settings.company_name}`;
    } else {
      document.title = `${settings.company_name} — Tax & Compliance Services`;
    }
  }, [settings.company_name, view]);

  // Load receipt by ref code if user refreshes /submit-documents?ref=...
  useEffect(() => {
    if (view !== 'documents' || receipt) return;
    const params = new URLSearchParams(window.location.search);
    const ref = params.get('ref');
    if (!ref) return;

    apiRequest<EnquiryReceipt>(`/api/enquiries/receipt/${encodeURIComponent(ref)}`)
      .then((data) => setReceipt(data))
      .catch(() => {
        // Keep page functional with dynamic company WhatsApp number even without receipt
      });
  }, [view, receipt]);

  // Sync browser back/forward buttons
  useEffect(() => {
    const onPopState = () => {
      const next = parseRouteFromLocation();
      setView(next.view);
      setAdminSection(next.adminSection);
      refreshPublicSettings();
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [refreshPublicSettings]);

  function navigateTo(path: string, nextView: RouteView, nextSection: AdminSection = 'all') {
    window.history.pushState({}, '', path);
    setView(nextView);
    setAdminSection(nextSection);
    window.scrollTo({ top: 0 });
    refreshPublicSettings();
  }

  function handleEnquirySubmitted(submittedReceipt: EnquiryReceipt) {
    setReceipt(submittedReceipt);
    navigateTo(
      `/submit-documents?ref=${encodeURIComponent(submittedReceipt.ref_code)}`,
      'documents'
    );
  }

  async function handleLogout() {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // Clear local session regardless
    }
    setAuthToken(null);
    setUser(null);
    navigateTo('/admin', 'admin', 'all');
  }

  if (view === 'documents') {
    return (
      <DocumentSubmissionPage
        settings={settings}
        receipt={receipt}
        onBackHome={() => {
          setReceipt(null);
          navigateTo('/', 'user');
        }}
      />
    );
  }

  if (view === 'admin') {
    if (restoringSession && !user) {
      return (
        <div className="min-h-screen bg-slate-50 flex items-center justify-center text-sm text-slate-500">
          Loading {settings.company_name} Admin...
        </div>
      );
    }

    if (!user) {
      return (
        <AdminAuth
          settings={settings}
          onAuthenticated={(authUser) => {
            setUser(authUser);
            const targetSection: AdminSection =
              adminSection === 'settings' && authUser.role !== 'super_admin'
                ? 'all'
                : adminSection;
            setAdminSection(targetSection);
            window.history.replaceState({}, '', adminPathForSection(targetSection));
          }}
          onBackHome={() => navigateTo('/', 'user')}
        />
      );
    }

    return (
      <AdminPanel
        user={user}
        settings={settings}
        activeSection={adminSection}
        onChangeSection={(nextSection) => {
          if (nextSection === 'settings' && user.role !== 'super_admin') return;
          navigateTo(adminPathForSection(nextSection), 'admin', nextSection);
        }}
        onSettingsUpdated={(updated) => setSettings(updated)}
        onUserUpdated={(updatedUser) => setUser(updatedUser)}
        onLogout={handleLogout}
        onBackHome={() => navigateTo('/', 'user')}
      />
    );
  }

  return (
    <UserPanel
      settings={settings}
      onEnquirySubmitted={handleEnquirySubmitted}
    />
  );
}
