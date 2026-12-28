import React, { useState, useEffect } from 'react';
import { Settings as SettingsIcon, Shield, ShieldCheck, Sparkles, AlertCircle, KeyRound, CheckCircle2 } from 'lucide-react';
import {
  fetchUserQuota,
  fetchUserSettings,
  updateUserSettings,
  type UserQuotaStatus,
} from '../services/api';
import { useAuth } from '../context/AuthContext';

export const Settings: React.FC = () => {
  const { user, linkOrUpdatePassword } = useAuth();
  const [retentionDays, setRetentionDays] = useState<number>(30);
  const [timezone, setTimezone] = useState<string>("Europe/Warsaw");
  const [quota, setQuota] = useState<UserQuotaStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');

  // Ustawianie / zmiana hasła do logowania e-mailem (np. dla iOS PWA)
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordMessage, setPasswordMessage] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);

  const hasPasswordLogin = Boolean(
    user?.providerData?.some((p) => p?.providerId === 'password')
  );

  const handleSetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordMessage(null);
    setPasswordError(null);

    if (newPassword.length < 6) {
      setPasswordError('Hasło musi mieć co najmniej 6 znaków.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('Hasła nie są identyczne.');
      return;
    }

    setSavingPassword(true);
    try {
      await linkOrUpdatePassword(newPassword);
      setNewPassword('');
      setConfirmPassword('');
      setPasswordMessage(
        `Hasło zostało zapisane. Możesz teraz logować się w aplikacji i PWA na telefonie adresem ${user?.email} oraz tym hasłem.`
      );
    } catch (err: any) {
      const code = err?.code || '';
      if (code === 'auth/requires-recent-login') {
        setPasswordError(
          'Ze względów bezpieczeństwa wyloguj się i zaloguj ponownie przez Google, a następnie od razu ustaw hasło.'
        );
      } else if (code === 'auth/weak-password') {
        setPasswordError('Hasło jest zbyt słabe (minimum 6 znaków).');
      } else if (code === 'auth/provider-already-linked') {
        setPasswordError('Metoda e-mail/hasło jest już powiązana z tym kontem.');
      } else {
        setPasswordError(err?.message || 'Nie udało się zapisać hasła.');
      }
    } finally {
      setSavingPassword(false);
    }
  };

  useEffect(() => {
    loadSettings();
  }, []);

  const loadSettings = async () => {
    try {
      const [settings, quotaData] = await Promise.all([
        fetchUserSettings(),
        fetchUserQuota().catch(() => null),
      ]);
      setRetentionDays(settings.trash_retention_days);
      if (settings.timezone) {
        setTimezone(settings.timezone);
      }
      if (quotaData) {
        setQuota(quotaData);
      }
    } catch (error) {
      console.error('Failed to load settings', error);
      setMessage('Błąd wczytywania ustawień.');
    } finally {
      setLoading(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    setMessage('');
    try {
      await updateUserSettings({ trash_retention_days: retentionDays, timezone });
      setMessage('Ustawienia zapisane pomyślnie.');
    } catch (error) {
      console.error('Failed to save settings', error);
      setMessage('Błąd zapisywania ustawień.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex-1 flex justify-center items-center">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-slate-900 dark:border-white"></div>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-auto bg-slate-50 dark:bg-slate-900/50 p-6 md:p-8">
      <div className="max-w-2xl mx-auto space-y-8">
        <div className="flex items-center space-x-3 mb-8">
          <SettingsIcon className="w-7 h-7 text-slate-600 dark:text-slate-300" strokeWidth={1.75} />
          <h1 className="text-3xl font-bold text-slate-800 dark:text-slate-100 tracking-tight">
            Ustawienia
          </h1>
        </div>

        {/* Plan & AI Quota Card */}
        {quota && (
          <div className="bg-white dark:bg-slate-800 rounded-3xl p-6 shadow-sm border border-slate-100 dark:border-slate-700 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                {quota.plan === 'admin' ? (
                  <ShieldCheck className="w-5 h-5 text-slate-600 dark:text-slate-300" strokeWidth={1.75} />
                ) : quota.plan === 'pro' ? (
                  <Shield className="w-5 h-5 text-slate-600 dark:text-slate-300" strokeWidth={1.75} />
                ) : (
                  <Sparkles className="w-5 h-5 text-slate-600 dark:text-slate-300" strokeWidth={1.75} />
                )}
                <h2 className="text-xl font-semibold text-slate-800 dark:text-slate-100">
                  Twój plan i limity AI
                </h2>
              </div>
              <span
                className={`px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wide ${
                  quota.plan === 'admin'
                    ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                    : quota.plan === 'pro'
                    ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-200'
                    : 'bg-blue-50 text-[#005BBF] dark:bg-blue-950/50 dark:text-blue-200'
                }`}
              >
                {quota.plan === 'admin'
                  ? 'Administrator'
                  : quota.plan === 'pro'
                  ? 'Plan Pro — aktywny'
                  : 'Pakiet startowy Free Trial'}
              </span>
            </div>

            {quota.ai_blocked && (
              <div className="flex items-start gap-2.5 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 p-3.5 text-xs text-rose-700 dark:text-rose-200">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>Dostęp do funkcji AI dla tego konta jest obecnie zablokowany przez administratora. Twoje notatki i eksport PDF pozostają w pełni dostępne.</span>
              </div>
            )}

            {quota.plan === 'free' &&
              quota.require_verified_email_for_free &&
              !quota.email_verified && (
                <div className="flex items-start gap-2.5 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 p-3.5 text-xs text-amber-800 dark:text-amber-200">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>Potwierdź swój adres e-mail (lub zaloguj się przez Google/Facebook), aby odblokować darmowy pakiet startowy AI.</span>
                </div>
              )}

            {quota.plan === 'admin' ? (
              <p className="text-sm text-slate-600 dark:text-slate-300">
                Konto administratora — funkcje AI działają bez dziennych limitów, a zużycie tokenów jest rejestrowane w Panelu Admina.
              </p>
            ) : quota.plan === 'pro' ? (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div className="rounded-2xl bg-slate-50 dark:bg-slate-900/60 p-3.5 border border-slate-200/70 dark:border-slate-700">
                    <div className="text-slate-500">Analizy AI dzisiaj</div>
                    <div className="text-lg font-bold text-slate-900 dark:text-white mt-0.5">
                      {quota.pro_limits.daily_calls_used} / {quota.pro_limits.daily_calls_limit}
                    </div>
                  </div>
                  <div className="rounded-2xl bg-slate-50 dark:bg-slate-900/60 p-3.5 border border-slate-200/70 dark:border-slate-700">
                    <div className="text-slate-500">Wizualizacje rzutów dziś</div>
                    <div className="text-lg font-bold text-slate-900 dark:text-white mt-0.5">
                      {quota.pro_limits.daily_image_used} / {quota.pro_limits.daily_image_limit}
                    </div>
                  </div>
                  <div className="rounded-2xl bg-slate-50 dark:bg-slate-900/60 p-3.5 border border-slate-200/70 dark:border-slate-700">
                    <div className="text-slate-500">Sesje Live dzisiaj</div>
                    <div className="text-lg font-bold text-slate-900 dark:text-white mt-0.5">
                      {quota.pro_limits.daily_live_used} / {quota.pro_limits.daily_live_limit}
                    </div>
                  </div>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Miesięczny budżet AI ({quota.month}):{' '}
                  <strong>{quota.pro_limits.monthly_cost_pln.toFixed(2)} PLN</strong> /{' '}
                  <strong>{quota.pro_limits.monthly_cost_cap_pln.toFixed(0)} PLN</strong> • Limity dzienne odnawiają się o 00:00 UTC.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-sm text-slate-600 dark:text-slate-400">
                  Każde nowe konto otrzymuje jednorazowy pakiet startowy na przetestowanie funkcji AI. Zwykłe notatki, projekty i eksport PDF/DOCX działają bez żadnych limitów.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div className="rounded-2xl bg-slate-50 dark:bg-slate-900/60 p-3.5 border border-slate-200/70 dark:border-slate-700">
                    <div className="text-slate-500">Analizy AI (pakiet)</div>
                    <div className="text-lg font-bold text-slate-900 dark:text-white mt-0.5">
                      {quota.free_trial.calls_used} / {quota.free_trial.calls_limit}
                    </div>
                    <div className="mt-2 h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                      <div
                        className="h-full bg-[#005BBF] rounded-full"
                        style={{
                          width: `${Math.min(
                            100,
                            quota.free_trial.calls_limit > 0
                              ? (quota.free_trial.calls_used / quota.free_trial.calls_limit) * 100
                              : 100
                          )}%`,
                        }}
                      />
                    </div>
                  </div>
                  <div className="rounded-2xl bg-slate-50 dark:bg-slate-900/60 p-3.5 border border-slate-200/70 dark:border-slate-700">
                    <div className="text-slate-500">Wizualizacje rzutów</div>
                    <div className="text-lg font-bold text-slate-900 dark:text-white mt-0.5">
                      {quota.free_trial.image_used} / {quota.free_trial.image_limit}
                    </div>
                  </div>
                  <div className="rounded-2xl bg-slate-50 dark:bg-slate-900/60 p-3.5 border border-slate-200/70 dark:border-slate-700">
                    <div className="text-slate-500">Sesje Live</div>
                    <div className="text-lg font-bold text-slate-900 dark:text-white mt-0.5">
                      {quota.free_trial.live_used} / {quota.free_trial.live_limit}
                    </div>
                  </div>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Potrzebujesz pełnego dostępu do pracy z klientami (Plan Pro)? Napisz na{' '}
                  <a
                    href="mailto:przemek.rakotny@gmail.com?subject=KeepGoals%20Plan%20Pro"
                    className="text-[#005BBF] font-semibold hover:underline"
                  >
                    przemek.rakotny@gmail.com
                  </a>
                  .
                </p>
              </div>
            )}
          </div>
        )}

        {/* Hasło do logowania e-mailem (działa też w iOS PWA) */}
        {user?.email && (
          <div className="bg-white dark:bg-slate-800 rounded-3xl p-6 shadow-sm border border-slate-100 dark:border-slate-700 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <KeyRound className="w-5 h-5 text-slate-600 dark:text-slate-300" strokeWidth={1.75} />
                <h2 className="text-xl font-semibold text-slate-800 dark:text-slate-100">
                  {hasPasswordLogin ? 'Zmień hasło do logowania' : 'Ustaw hasło do logowania e-mailem'}
                </h2>
              </div>
              <span className="px-3 py-1 rounded-full text-xs font-semibold bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200">
                {user.email}
              </span>
            </div>

            <p className="text-sm text-slate-600 dark:text-slate-400">
              {hasPasswordLogin
                ? 'Możesz logować się adresem e-mail i hasłem (również w aplikacji PWA na telefonie), zachowując wszystkie swoje notatki i projekty.'
                : 'Twoje konto korzysta obecnie z logowania Google. Ustaw hasło poniżej, aby móc logować się też bezpośrednio e-mailem i hasłem (np. w aplikacji PWA na iPhone) bez utraty danych.'}
            </p>

            <form onSubmit={handleSetPassword} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">
                    Nowe hasło (min. 6 znaków)
                  </label>
                  <input
                    type="password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white rounded-xl px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-white"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">
                    Powtórz hasło
                  </label>
                  <input
                    type="password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white rounded-xl px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-white"
                    required
                  />
                </div>
              </div>

              {passwordError && (
                <div className="flex items-start gap-2 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-200">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{passwordError}</span>
                </div>
              )}

              {passwordMessage && (
                <div className="flex items-start gap-2 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700 px-3.5 py-2.5 text-xs text-slate-700 dark:text-slate-200">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{passwordMessage}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={savingPassword}
                className="px-5 py-2.5 rounded-full bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-sm font-semibold hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-50"
              >
                {savingPassword
                  ? 'Zapisywanie...'
                  : hasPasswordLogin
                  ? 'Zmień hasło'
                  : 'Ustaw hasło do konta'}
              </button>
            </form>
          </div>
        )}

        <div className="bg-white dark:bg-slate-800 rounded-3xl p-6 shadow-sm border border-slate-100 dark:border-slate-700">
          <h2 className="text-xl font-semibold mb-6 text-slate-800 dark:text-slate-100">
            Opcje kosza (Trash)
          </h2>
          
          <div className="space-y-4">
            <p className="text-slate-600 dark:text-slate-400 text-sm">
              Zdecyduj, po jakim czasie notatki usunięte do kosza będą trwale usuwane (bez możliwości przywrócenia).
            </p>

            <div className="flex flex-col space-y-3 mt-4">
              <label className="flex items-center space-x-3 cursor-pointer group">
                <input
                  type="radio"
                  name="retention"
                  value={7}
                  checked={retentionDays === 7}
                  onChange={() => setRetentionDays(7)}
                  className="w-4 h-4 text-slate-900 border-slate-300 focus:ring-slate-900 dark:focus:ring-white dark:border-slate-600 dark:checked:bg-white"
                />
                <span className="text-slate-700 dark:text-slate-200 group-hover:text-slate-900 dark:group-hover:text-white transition-colors">
                  Po 7 dniach
                </span>
              </label>

              <label className="flex items-center space-x-3 cursor-pointer group">
                <input
                  type="radio"
                  name="retention"
                  value={30}
                  checked={retentionDays === 30}
                  onChange={() => setRetentionDays(30)}
                  className="w-4 h-4 text-slate-900 border-slate-300 focus:ring-slate-900 dark:focus:ring-white dark:border-slate-600 dark:checked:bg-white"
                />
                <span className="text-slate-700 dark:text-slate-200 group-hover:text-slate-900 dark:group-hover:text-white transition-colors">
                  Po 30 dniach (domyślnie)
                </span>
              </label>

              <label className="flex items-center space-x-3 cursor-pointer group">
                <input
                  type="radio"
                  name="retention"
                  value={0}
                  checked={retentionDays === 0}
                  onChange={() => setRetentionDays(0)}
                  className="w-4 h-4 text-slate-900 border-slate-300 focus:ring-slate-900 dark:focus:ring-white dark:border-slate-600 dark:checked:bg-white"
                />
                <span className="text-slate-700 dark:text-slate-200 group-hover:text-slate-900 dark:group-hover:text-white transition-colors">
                  Nigdy (wymaga ręcznego czyszczenia kosza)
                </span>
              </label>
            </div>
          </div>

          <div className="mt-8 pt-6 border-t border-slate-100 dark:border-slate-700">
            <h2 className="text-xl font-semibold mb-3 text-slate-800 dark:text-slate-100">
              Strefa czasowa (Timezone)
            </h2>
            <p className="text-slate-600 dark:text-slate-400 text-sm mb-4">
              Wybierz strefę czasową do przeliczania terminów z transkrypcji AI oraz kalendarza.
            </p>
            <select
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              className="w-full max-w-md p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-200 font-medium focus:ring-2 focus:ring-[#143109] outline-none"
            >
              <option value="Europe/Warsaw">Europe/Warsaw (UTC+1/UTC+2)</option>
              <option value="Europe/London">Europe/London (UTC+0/UTC+1)</option>
              <option value="Europe/Berlin">Europe/Berlin (UTC+1/UTC+2)</option>
              <option value="America/New_York">America/New_York (EST/EDT)</option>
              <option value="America/Chicago">America/Chicago (CST/CDT)</option>
              <option value="America/Denver">America/Denver (MST/MDT)</option>
              <option value="America/Los_Angeles">America/Los_Angeles (PST/PDT)</option>
              <option value="Asia/Tokyo">Asia/Tokyo (JST)</option>
              <option value="Australia/Sydney">Australia/Sydney (AEST)</option>
            </select>
          </div>

          <div className="mt-8 pt-6 border-t border-slate-100 dark:border-slate-700 flex items-center justify-between">
            <span className={`text-sm ${message.includes('Błąd') ? 'text-rose-500' : 'text-emerald-500'}`}>
              {message}
            </span>
            <button
              onClick={handleSave}
              disabled={saving}
              className="px-6 py-2.5 bg-slate-900 hover:bg-slate-800 dark:bg-white dark:hover:bg-slate-100 text-white dark:text-slate-900 rounded-xl font-medium transition-colors disabled:opacity-50"
            >
              {saving ? 'Zapisywanie...' : 'Zapisz zmiany'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
