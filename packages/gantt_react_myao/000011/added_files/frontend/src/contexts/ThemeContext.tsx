/**
 * ライト/ダークテーマの状態を提供するプロバイダー
 * 設定は localStorage に保存し、未設定の場合はOSの設定に従う。
 */
import { useEffect, type ReactNode } from 'react';
import { useLocalStorage } from '../hooks/useLocalStorage';
import { ThemeContext } from './useTheme';

interface ThemeProviderProps {
  children: ReactNode;
}

export function ThemeProvider({ children }: ThemeProviderProps) {
  // Check system preference
  const prefersDark =
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches;

  const [darkMode, setDarkMode] = useLocalStorage<boolean>(
    'gantt_darkMode',
    prefersDark
  );

  // Apply theme to document
  useEffect(() => {
    document.documentElement.setAttribute(
      'data-theme',
      darkMode ? 'dark' : 'light'
    );
    // 入力欄・スクロールバーなどの標準の部品も、アプリのテーマに合わせる（OS の設定と違っていても）
    document.documentElement.style.colorScheme = darkMode ? 'dark' : 'light';
    // スマホのブラウザーの上の帯の色もテーマに合わせる
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', darkMode ? '#1a1d21' : '#ffffff');
  }, [darkMode]);

  // Listen for system preference changes
  useEffect(() => {
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = (e: MediaQueryListEvent) => {
      // Only auto-switch if user hasn't manually set a preference
      const hasUserPreference = localStorage.getItem('gantt_darkMode') !== null;
      if (!hasUserPreference) {
        setDarkMode(e.matches);
      }
    };

    mediaQuery.addEventListener('change', handleChange);
    return () => mediaQuery.removeEventListener('change', handleChange);
  }, [setDarkMode]);

  const toggleDarkMode = () => {
    setDarkMode(!darkMode);
  };

  return (
    <ThemeContext.Provider value={{ darkMode, toggleDarkMode }}>
      {children}
    </ThemeContext.Provider>
  );
}
