'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  ArrowRight,
  AlertCircle,
  CheckCircle2,
  KeyRound,
  Send,
  ShieldCheck,
  ExternalLink,
  RefreshCw,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { LanguageSwitcher } from '@/components/layout/LanguageSwitcher';
import { apiClient } from '@/lib/api';
import { useTranslation } from '@/lib/i18n';

type Step = 'request' | 'verify' | 'done';

interface ForgotPasswordResponse {
  sent: boolean;
  channel: 'TELEGRAM' | 'TELEGRAM_NOT_LINKED';
  botUrl: string;
  expiresInMinutes: number;
}

export default function ForgotPasswordPage() {
  const { t, lang } = useTranslation();

  const [step, setStep] = useState<Step>('request');
  const [identifier, setIdentifier] = useState('');
  const [code, setCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');

  const [botUrl, setBotUrl] = useState('');
  const [telegramNotLinked, setTelegramNotLinked] = useState(false);
  const [cooldownSec, setCooldownSec] = useState(0);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (cooldownSec <= 0) return;
    const timer = setInterval(() => {
      setCooldownSec((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [cooldownSec]);

  const copy = {
    uz: {
      title: 'Parolni tiklash',
      subtitle: 'Telefon raqamingiz yoki emailingizni kiriting — tasdiqlash kodini Telegram botingizga yuboramiz.',
      identifierLabel: 'Telefon raqami yoki Email',
      identifierPlaceholder: '+998 90 123 45 67 / email@gmail.com',
      sendCodeBtn: 'Telegramga kod yuborish',
      notLinkedTitle: 'Telegram bot hali ulanmagan',
      notLinkedDesc:
        'Kod yuborish uchun avval Sweet CANDY Telegram botini oching, /start bosing va «📱 Telefon raqamni ulash» tugmasi orqali raqamingizni ulang. So‘ngra quyidagi tugmani bosing.',
      openBotBtn: 'Telegram botni ochish',
      retrySendBtn: 'Uladim — kodni yuborish',
      verifyTitle: 'Kodni kiriting va yangi parol o‘rnating',
      verifySubtitle: 'Telegram botingizga yuborilgan 6 xonali tasdiqlash kodini kiriting.',
      codeLabel: '6 xonali tasdiqlash kodi',
      newPassLabel: 'Yangi parol (kamida 8 belgi)',
      confirmPassLabel: 'Yangi parolni tasdiqlang',
      resetBtn: 'Parolni yangilash',
      resendBtn: 'Kodni qayta yuborish',
      resendWait: (s: number) => `Qayta yuborish (${s}s)`,
      changeAccount: 'Boshqa raqam / email kiritish',
      doneTitle: 'Parolingiz yangilandi!',
      doneDesc: 'Endi yangi parolingiz bilan hisobingizga kirishingiz mumkin.',
      goLoginBtn: 'Tizimga kirish',
      backToLogin: 'Kirish sahifasiga qaytish',
      errIdentifier: 'Telefon raqami yoki email kiriting.',
      errCode: '6 xonali tasdiqlash kodini kiriting.',
      errPasswordLen: 'Yangi parol kamida 8 ta belgidan iborat bo‘lishi kerak.',
      errPasswordMatch: 'Parollar mos kelmadi.',
    },
    ru: {
      title: 'Восстановление пароля',
      subtitle: 'Введите номер телефона или email — мы отправим код подтверждения в ваш Telegram-бот.',
      identifierLabel: 'Номер телефона или Email',
      identifierPlaceholder: '+998 90 123 45 67 / email@gmail.com',
      sendCodeBtn: 'Отправить код в Telegram',
      notLinkedTitle: 'Telegram-бот ещё не подключён',
      notLinkedDesc:
        'Чтобы получить код, откройте Telegram-бот Sweet CANDY, нажмите /start и поделитесь номером через кнопку «📱 Telefon raqamni ulash». Затем нажмите кнопку ниже.',
      openBotBtn: 'Открыть Telegram-бот',
      retrySendBtn: 'Готово — отправить код',
      verifyTitle: 'Введите код и новый пароль',
      verifySubtitle: 'Укажите 6-значный код, отправленный в ваш Telegram-бот.',
      codeLabel: '6-значный код подтверждения',
      newPassLabel: 'Новый пароль (минимум 8 символов)',
      confirmPassLabel: 'Подтвердите новый пароль',
      resetBtn: 'Обновить пароль',
      resendBtn: 'Отправить код повторно',
      resendWait: (s: number) => `Повторно (${s}с)`,
      changeAccount: 'Ввести другой номер / email',
      doneTitle: 'Пароль обновлён!',
      doneDesc: 'Теперь вы можете войти в аккаунт с новым паролем.',
      goLoginBtn: 'Войти в аккаунт',
      backToLogin: 'Вернуться ко входу',
      errIdentifier: 'Введите номер телефона или email.',
      errCode: 'Введите 6-значный код подтверждения.',
      errPasswordLen: 'Новый пароль должен содержать минимум 8 символов.',
      errPasswordMatch: 'Пароли не совпадают.',
    },
    en: {
      title: 'Reset Password',
      subtitle: 'Enter your phone number or email — we will send a verification code to your Telegram bot.',
      identifierLabel: 'Phone Number or Email',
      identifierPlaceholder: '+998 90 123 45 67 / email@gmail.com',
      sendCodeBtn: 'Send code to Telegram',
      notLinkedTitle: 'Telegram bot is not linked yet',
      notLinkedDesc:
        'To receive your reset code, open the Sweet CANDY Telegram bot, press /start, and share your phone number via "📱 Telefon raqamni ulash". Then tap retry below.',
      openBotBtn: 'Open Telegram Bot',
      retrySendBtn: 'Linked — send code now',
      verifyTitle: 'Enter code & new password',
      verifySubtitle: 'Enter the 6-digit code sent to your Telegram bot.',
      codeLabel: '6-digit verification code',
      newPassLabel: 'New password (min 8 chars)',
      confirmPassLabel: 'Confirm new password',
      resetBtn: 'Update password',
      resendBtn: 'Resend code',
      resendWait: (s: number) => `Resend (${s}s)`,
      changeAccount: 'Use a different phone / email',
      doneTitle: 'Password updated!',
      doneDesc: 'You can now sign in with your new password.',
      goLoginBtn: 'Go to Sign In',
      backToLogin: 'Back to Sign In',
      errIdentifier: 'Please enter your phone number or email.',
      errCode: 'Please enter the 6-digit verification code.',
      errPasswordLen: 'New password must be at least 8 characters.',
      errPasswordMatch: 'Passwords do not match.',
    },
  }[lang];

  const handleRequestCode = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setError('');
    setTelegramNotLinked(false);

    const trimmed = identifier.trim();
    if (trimmed.length < 3) {
      setError(copy.errIdentifier);
      return;
    }

    setLoading(true);
    try {
      const res = await apiClient<ForgotPasswordResponse>('/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ identifier: trimmed }),
      });

      if (res.botUrl) setBotUrl(res.botUrl);

      if (res.sent) {
        setStep('verify');
        setCooldownSec(60);
      } else {
        setTelegramNotLinked(true);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : t.common.error);
    } finally {
      setLoading(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const cleanCode = code.trim();
    if (!/^\d{6}$/.test(cleanCode)) {
      setError(copy.errCode);
      return;
    }
    if (newPassword.length < 8) {
      setError(copy.errPasswordLen);
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setError(copy.errPasswordMatch);
      return;
    }

    setLoading(true);
    try {
      await apiClient('/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({
          identifier: identifier.trim(),
          code: cleanCode,
          newPassword,
          confirmNewPassword,
        }),
      });
      setStep('done');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : t.common.error);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-[calc(100vh-16rem)] flex items-center justify-center p-4 sm:p-6 py-12">
      <div className="w-full max-w-md bg-white rounded-3xl border border-[#EEE6E9] shadow-card p-6 sm:p-10 space-y-6">
        <div className="flex justify-end">
          <LanguageSwitcher variant="header" />
        </div>

        <div className="text-center space-y-2.5">
          <div className="w-16 h-16 rounded-2xl bg-[#FFF0F5] border border-[#F5D6DF] text-[#C83F72] flex items-center justify-center mx-auto shadow-soft">
            {step === 'done' ? (
              <CheckCircle2 className="w-8 h-8 text-emerald-600" />
            ) : step === 'verify' ? (
              <ShieldCheck className="w-8 h-8" />
            ) : (
              <KeyRound className="w-8 h-8" />
            )}
          </div>

          <h1 className="text-2xl font-black tracking-tight text-[#29252A]">
            {step === 'done' ? copy.doneTitle : step === 'verify' ? copy.verifyTitle : copy.title}
          </h1>
          <p className="text-xs sm:text-sm text-[#5E545E] leading-relaxed">
            {step === 'done' ? copy.doneDesc : step === 'verify' ? copy.verifySubtitle : copy.subtitle}
          </p>
        </div>

        {error && (
          <div
            role="alert"
            className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-start gap-2"
          >
            <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {step === 'request' && (
          <form onSubmit={handleRequestCode} className="space-y-4">
            <Input
              id="identifier"
              name="identifier"
              type="text"
              autoComplete="username email"
              label={copy.identifierLabel}
              placeholder={copy.identifierPlaceholder}
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              className="text-base sm:text-sm min-h-[44px]"
              required
            />

            <Button
              type="submit"
              variant="primary"
              size="lg"
              isLoading={loading}
              className="w-full min-h-[46px] rounded-2xl font-bold transition-all duration-200 motion-reduce:transition-none"
            >
              <Send className="w-4 h-4 mr-2" /> {copy.sendCodeBtn}
            </Button>

            {telegramNotLinked && (
              <div className="p-4 rounded-2xl bg-[#FFF8EF] border border-[#F0DCC2] space-y-3 text-left">
                <p className="text-xs font-bold text-[#70452F]">{copy.notLinkedTitle}</p>
                <p className="text-xs text-[#5E545E] leading-relaxed">{copy.notLinkedDesc}</p>
                <div className="flex flex-col sm:flex-row gap-2 pt-1">
                  {botUrl && (
                    <a
                      href={botUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 py-2 rounded-xl bg-[#E85D8E] hover:bg-[#C83F72] text-white text-xs font-bold transition-colors motion-reduce:transition-none"
                    >
                      <ExternalLink className="w-3.5 h-3.5" /> {copy.openBotBtn}
                    </a>
                  )}
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => handleRequestCode()}
                    isLoading={loading}
                    className="min-h-[44px] rounded-xl text-xs font-semibold"
                  >
                    <RefreshCw className="w-3.5 h-3.5 mr-1.5" /> {copy.retrySendBtn}
                  </Button>
                </div>
              </div>
            )}
          </form>
        )}

        {step === 'verify' && (
          <form onSubmit={handleResetPassword} className="space-y-4">
            <Input
              id="code"
              name="code"
              type="text"
              inputMode="numeric"
              pattern="[0-9]{6}"
              maxLength={6}
              label={copy.codeLabel}
              placeholder="123456"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              className="text-center text-lg font-mono font-bold tracking-[0.35em] tabular-nums min-h-[48px]"
              required
            />

            <Input
              id="newPassword"
              name="newPassword"
              type="password"
              autoComplete="new-password"
              label={copy.newPassLabel}
              placeholder="••••••••"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="text-base sm:text-sm min-h-[44px]"
              required
            />

            <Input
              id="confirmNewPassword"
              name="confirmNewPassword"
              type="password"
              autoComplete="new-password"
              label={copy.confirmPassLabel}
              placeholder="••••••••"
              value={confirmNewPassword}
              onChange={(e) => setConfirmNewPassword(e.target.value)}
              className="text-base sm:text-sm min-h-[44px]"
              required
            />

            <Button
              type="submit"
              variant="primary"
              size="lg"
              isLoading={loading}
              className="w-full min-h-[46px] rounded-2xl font-bold transition-all duration-200 motion-reduce:transition-none"
            >
              {copy.resetBtn} <ArrowRight className="w-4 h-4 ml-1.5" />
            </Button>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setStep('request');
                  setError('');
                }}
                className="min-h-[40px] text-xs font-semibold text-[#5E545E] hover:text-[#29252A] underline"
              >
                {copy.changeAccount}
              </button>

              <button
                type="button"
                disabled={cooldownSec > 0 || loading}
                onClick={() => handleRequestCode()}
                className="min-h-[40px] text-xs font-bold text-[#C83F72] hover:text-[#E85D8E] disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {cooldownSec > 0 ? copy.resendWait(cooldownSec) : copy.resendBtn}
              </button>
            </div>
          </form>
        )}

        {step === 'done' && (
          <Link href="/login?reset=1" className="block pt-2">
            <Button
              variant="primary"
              size="lg"
              className="w-full min-h-[46px] rounded-2xl font-bold transition-all duration-200 motion-reduce:transition-none"
            >
              {copy.goLoginBtn} <ArrowRight className="w-4 h-4 ml-1.5" />
            </Button>
          </Link>
        )}

        {step !== 'done' && (
          <div className="pt-2 border-t border-[#EEE6E9]">
            <Link href="/login" className="block">
              <Button variant="outline" className="w-full min-h-[44px] rounded-2xl text-xs font-semibold">
                <ArrowLeft className="w-4 h-4 mr-2" /> {copy.backToLogin}
              </Button>
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}
