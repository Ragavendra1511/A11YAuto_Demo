import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink } from 'react-router-dom';
import type { User } from '../types';

interface LayoutProps {
  user: User;
  onLogout: () => void;
  children: ReactNode;
}

export function Layout({ user, onLogout, children }: LayoutProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuWrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (menuWrapRef.current && !menuWrapRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  return (
    <div className="app-shell">
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>

      <header className="topbar">
        <div className="topbar-inner">
          <div className="topbar-left">
            <Link to="/" className="brand-link" aria-label="AccessLens home">
              <span className="brand-mark" aria-hidden="true">
                AL
              </span>
              <span>AccessLens</span>
            </Link>

            <nav className="topbar-nav" aria-label="Main navigation">
              <NavLink
                to="/"
                end
                className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}
              >
                New scan
              </NavLink>
              <NavLink
                to="/history"
                className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}
              >
                History
              </NavLink>
              {user.role === 'administrator' && (
                <NavLink
                  to="/rules"
                  className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}
                >
                  Rules
                </NavLink>
              )}
            </nav>
          </div>

          <div className="user-menu-wrap" ref={menuWrapRef}>
            <button
              type="button"
              className="user-menu-btn"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((prev) => !prev)}
            >
              <span>{user.name}</span>
              <span aria-hidden="true">▾</span>
            </button>

            {menuOpen && (
              <div className="user-menu-dropdown" role="menu" aria-label="User menu">
                <div className="user-menu-meta">
                  <div>{user.email}</div>
                  <div>Role: {user.role === 'administrator' ? 'Administrator' : 'Tester'}</div>
                </div>
                {user.role === 'administrator' && (
                  <Link
                    to="/admin"
                    role="menuitem"
                    className="user-menu-item"
                    onClick={() => setMenuOpen(false)}
                  >
                    Admin settings &amp; users
                  </Link>
                )}
                <button
                  type="button"
                  role="menuitem"
                  className="user-menu-item"
                  onClick={() => {
                    setMenuOpen(false);
                    onLogout();
                  }}
                >
                  Sign out
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      <main id="main-content" className="app-main" tabIndex={-1}>
        {children}
      </main>
    </div>
  );
}
