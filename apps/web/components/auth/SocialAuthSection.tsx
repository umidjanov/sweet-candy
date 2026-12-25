'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Send, Phone, Store, ShoppingBag, AlertCircle, CheckCircle2, ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { apiClient, getApiBase, ApiError } from '@/lib/api';
import { useAuth, User } from '@/lib/auth-context';
import { useTelegram } from '@/components/telegram/telegram-provider';
import { useTranslation } from '@/lib/i18n';

interface SocialAuthSectionProps {
  mode: 'login' | 'customer' | 'seller';
  redirect?: string;
  position?: 'top' | 'bottom';
  onError?: (message: string) => void;
}

export const SocialAuthSection: React.FC<SocialAuthSectionProps> = ({
  mode,
  redirect = '/',
  position = 'top',
  onError,
}) => {
  const router = useRouter();
  const { completeAuthSession } = useAuth();
  const { isTelegramWebApp, initData, telegramUser, webApp, triggerHaptic, requestContact } = useTelegram();
  const { lang } = useTranslation();

  const [googleConfig, setGoogleConfig] = useState<{
    enabled: boolean;
    botUrl?: string;
  } | null>(null);
  const [tgLoading, setTgLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [localError, setLocalError] = useState('');
  const [infoMsg, setInfoMsg] = useState('');

  // Inline Telegram quick-registration state when Telegram account is not yet registered
  const [showTgSignup, setShowTgSignup] = useState(false);
  const [tgRole, setTgRole] = useState<'CUSTOMER' | 'SELLER'>(
    mode === 'seller' ? 'SELLER' : 'CUSTOMER'
  );
  const [phone, setPhone] = useState('');
  const [storeName, setStoreName] = useState('');
  const [description, setDescription] = useState('');
  const [address, setAddress] = useState('');
  const [city, setCity] = useState('Tashkent');
  const [serviceArea, setServiceArea] = useState('');

  useEffect(() => {
    apiClient<{ enabled: boolean; botUrl?: string }>('/auth/google/config')
      .then((res) => setGoogleConfig(res))
      .catch(() => setGoogleConfig({ enabled: false }));
  }, []);

  const botHandle = (googleConfig?.botUrl || 'https://t.me/Cake_diyora_bot')
    .replace(/^https?:\/\/t\.me\//i, '')
    .replace(/^@/, '')
    .split(/[/?#]/)[0] || 'Cake_diyora_bot';

  const copy = {
    uz: {
      orDivider: position === 'top' ? 'yoki telefon / email orqali' : 'yoki tezkor kirish',
      tgBtn: telegramUser?.first_name
        ? `Telegram orqali davom etish (${telegramUser.first_name})`
        : 'Telegram orqali davom etish',
      tgBotHint: 'Telegram botga avtomatik ulanadi',
      openTgBotBtn: `Telegram botni ochish (@${botHandle})`,
      googleBtn: mode === 'login' ? 'Google hisobi bilan kirish' : 'Google hisobi bilan ro‘yxatdan o‘tish',
      googleHint: 'Telefoningizdagi Google akkauntini tanlang',
      googleNotConfigured:
        'Google orqali kirishni yoqish uchun serverda GOOGLE_CLIENT_ID va GOOGLE_CLIENT_SECRET sozlanishi kerak.',
      googleOpenedInBrowser:
        'Google sahifasi brauzerda ochildi. Telefoningizdagi Google akkauntini tanlaganingizdan so‘ng Telegram botingiz avtomatik ulanadi!',
      tgSignupTitle: 'Telegram hisobingiz bilan tezkor ro‘yxatdan o‘tish',
      tgSignupSubtitle: 'Rolingizni tanlang — hisobingiz va Telegram botingiz darhol ulanadi:',
      roleCustomer: 'Xaridor',
      roleSeller: 'Qandolatchi (Sotuvchi)',
      phoneLabel: 'Telefon raqami (ixtiyoriy)',
      phoneSellerLabel: 'Telefon raqami',
      sharePhoneBtn: '📱 Telegram raqamni olish',
      storeNameLabel: 'Do‘kon nomi',
      descLabel: 'Do‘kon tavsifi',
      cityLabel: 'Shahar',
      addressLabel: 'Do‘kon manzili',
      areaLabel: 'Xizmat hududi',
      completeTgSignup: 'Tasdiqlash va kirish',
    },
    ru: {
      orDivider: position === 'top' ? 'или через телефон / email' : 'или быстрый вход',
      tgBtn: telegramUser?.first_name
        ? `Продолжить через Telegram (${telegramUser.first_name})`
        : 'Продолжить через Telegram',
      tgBotHint: 'Автоматически подключит Telegram-бот',
      openTgBotBtn: `Открыть Telegram-бот (@${botHandle})`,
      googleBtn: mode === 'login' ? 'Войти через Google' : 'Регистрация через Google',
      googleHint: 'Выберите Google-аккаунт на вашем телефоне',
      googleNotConfigured:
        'Для входа через Google необходимо настроить GOOGLE_CLIENT_ID и GOOGLE_CLIENT_SECRET на сервере.',
      googleOpenedInBrowser:
        'Страница Google открыта в браузере. После выбора Google-аккаунта ваш Telegram-бот подключится автоматически!',
      tgSignupTitle: 'Быстрая регистрация через Telegram',
      tgSignupSubtitle: 'Выберите роль — аккаунт и Telegram-бот подключатся автоматически:',
      roleCustomer: 'Покупатель',
      roleSeller: 'Кондитер (Продавец)',
      phoneLabel: 'Номер телефона (необязательно)',
      phoneSellerLabel: 'Номер телефона',
      sharePhoneBtn: '📱 Взять номер из Telegram',
      storeNameLabel: 'Название магазина',
      descLabel: 'Описание магазина',
      cityLabel: 'Город',
      addressLabel: 'Адрес магазина',
      areaLabel: 'Зона доставки',
      completeTgSignup: 'Подтвердить и войти',
    },
    en: {
      orDivider: position === 'top' ? 'or continue with phone / email' : 'or continue quickly',
      tgBtn: telegramUser?.first_name
        ? `Continue with Telegram (${telegramUser.first_name})`
        : 'Continue with Telegram',
      tgBotHint: 'Automatically links your Telegram bot',
      openTgBotBtn: `Open Telegram Bot (@${botHandle})`,
      googleBtn: mode === 'login' ? 'Continue with Google' : 'Sign up with Google',
      googleHint: 'Select your Google account on your phone',
      googleNotConfigured:
        'Google Sign-In requires GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET configured on the server.',
      googleOpenedInBrowser:
        'Google Sign-In opened in your browser. Once you pick your Google account, your Telegram bot links automatically!',
      tgSignupTitle: 'Quick sign up with your Telegram account',
      tgSignupSubtitle: 'Choose your role — your account and Telegram bot will link automatically:',
      roleCustomer: 'Customer',
      roleSeller: 'Baker (Seller)',
      phoneLabel: 'Phone number (optional)',
      phoneSellerLabel: 'Phone number',
      sharePhoneBtn: '📱 Share Telegram phone',
      storeNameLabel: 'Store name',
      descLabel: 'Store description',
      cityLabel: 'City',
      addressLabel: 'Store address',
      areaLabel: 'Service area',
      completeTgSignup: 'Complete & Continue',
    },
  }[lang];

  const reportError = (msg: string) => {
    setLocalError(msg);
    onError?.(msg);
  };

  const redirectAfterAuth = (user: User) => {
    if (user.role === 'ADMIN') router.push('/admin');
    else if (user.role === 'SELLER') router.push('/seller/dashboard');
    else router.push(redirect || '/');
  };

  const handleTelegramContinue = async () => {
    if (!initData) {
      reportError('Telegram Mini App ma’lumotlari topilmadi. Botdan /start bosib Web Appni oching.');
      return;
    }

    setLocalError('');
    setInfoMsg('');
    setTgLoading(true);
    triggerHaptic('light');

    try {
      const res = await apiClient<{
        needsRegistration: boolean;
        user?: User;
        accessToken?: string;
      }>('/auth/telegram-webapp', {
        method: 'POST',
        body: JSON.stringify({ initData }),
      });

      if (!res.needsRegistration && res.user && res.accessToken) {
        completeAuthSession(res.user, res.accessToken);
        redirectAfterAuth(res.user);
        return;
      }

      setShowTgSignup(true);
    } catch (err: unknown) {
      reportError(err instanceof Error ? err.message : 'Telegram orqali kirishda xatolik');
    } finally {
      setTgLoading(false);
    }
  };

  const handleCompleteTelegramSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!initData) return;

    setLocalError('');
    setTgLoading(true);
    triggerHaptic('light');

    try {
      const res = await apiClient<{
        needsRegistration: boolean;
        user: User;
        accessToken: string;
      }>('/auth/telegram-webapp', {
        method: 'POST',
        body: JSON.stringify({
          initData,
          role: tgRole,
          phone: phone.trim() || undefined,
          ...(tgRole === 'SELLER'
            ? {
                storeName: storeName.trim(),
                description: description.trim(),
                address: address.trim(),
                city: city.trim(),
                serviceArea: serviceArea.trim(),
                publicPhone: phone.trim() || undefined,
              }
            : {}),
        }),
      });

      if (res.user && res.accessToken) {
        completeAuthSession(res.user, res.accessToken);
        redirectAfterAuth(res.user);
      }
    } catch (err: unknown) {
      reportError(err instanceof Error ? err.message : 'Ro‘yxatdan o‘tishda xatolik');
    } finally {
      setTgLoading(false);
    }
  };

  const handleShareTelegramPhone = async () => {
    triggerHaptic('light');
    const sharedPhone = await requestContact();
    if (sharedPhone) {
      setPhone(sharedPhone.startsWith('+') ? sharedPhone : `+${sharedPhone}`);
    }
  };

  const handleGoogleContinue = async () => {
    setLocalError('');
    setInfoMsg('');
    triggerHaptic('light');

    if (googleConfig && !googleConfig.enabled) {
      reportError(copy.googleNotConfigured);
      return;
    }

    setGoogleLoading(true);
    try {
      // Inside Telegram WebView, open Google OAuth in the system browser so the phone's Google accounts appear
      if (isTelegramWebApp && initData && webApp?.openLink) {
        const res = await apiClient<{ authUrl: string; enabled: boolean }>('/auth/google/prepare-webapp', {
          method: 'POST',
          body: JSON.stringify({
            mode,
            redirect,
            telegramInitData: initData,
          }),
        });
        if (res?.authUrl) {
          setInfoMsg(copy.googleOpenedInBrowser);
          webApp.openLink(res.authUrl);
        }
        return;
      }

      const apiBase = getApiBase();
      const target = `${apiBase}/auth/google/start?mode=${encodeURIComponent(mode)}&redirect=${encodeURIComponent(redirect || '/')}&appOrigin=${encodeURIComponent(window.location.origin)}`;
      window.location.href = target;
    } catch (err: unknown) {
      const msg =
        err instanceof ApiError && err.code === 'GOOGLE_AUTH_UNAVAILABLE'
          ? copy.googleNotConfigured
          : err instanceof Error
            ? err.message
            : 'Google orqali kirishda xatolik';
      reportError(msg);
    } finally {
      setGoogleLoading(false);
    }
  };

  const dividerEl = (
    <div className="relative flex items-center py-1">
      <div className="flex-grow border-t border-[#EEE6E9]" />
      <span className="flex-shrink mx-3 text-[11px] font-semibold uppercase tracking-wider text-[#817781]">
        {copy.orDivider}
      </span>
      <div className="flex-grow border-t border-[#EEE6E9]" />
    </div>
  );

  return (
    <div className="space-y-3.5">
      {position === 'bottom' && dividerEl}

      {localError && (
        <div
          role="alert"
          className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-start gap-2"
        >
          <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
          <span>{localError}</span>
        </div>
      )}

      {infoMsg && (
        <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-start gap-2">
          <CheckCircle2 className="w-4 h-4 flex-shrink-0 mt-0.5 text-emerald-600" />
          <span>{infoMsg}</span>
        </div>
      )}

      <div className="space-y-2.5">
        {/* Telegram Account Sign-In / Sign-Up (visible inside Telegram Mini App) */}
        {isTelegramWebApp && initData ? (
          <div className="space-y-2">
            <Button
              type="button"
              variant="primary"
              size="lg"
              isLoading={tgLoading && !showTgSignup}
              onClick={handleTelegramContinue}
              className="w-full min-h-[46px] rounded-2xl bg-[#229ED9] hover:bg-[#1b86ba] text-white font-bold shadow-sm transition-all duration-200 motion-reduce:transition-none"
            >
              <Send className="w-4 h-4 mr-2" />
              {copy.tgBtn}
            </Button>
            <p className="text-[11px] text-center text-[#5E545E]">{copy.tgBotHint}</p>
          </div>
        ) : (
          <a
            href={googleConfig?.botUrl || 'https://t.me/Cake_diyora_bot'}
            target="_blank"
            rel="noopener noreferrer"
            className="block"
          >
            <Button
              type="button"
              variant="outline"
              size="lg"
              className="w-full min-h-[44px] rounded-2xl border-[#229ED9]/40 text-[#1b86ba] hover:bg-[#229ED9]/5 font-semibold"
            >
              <Send className="w-4 h-4 mr-2 text-[#229ED9]" />
              {copy.openTgBotBtn}
            </Button>
          </a>
        )}

        {/* Inline Telegram Quick Registration Drawer */}
        {showTgSignup && isTelegramWebApp && initData && (
          <form
            onSubmit={handleCompleteTelegramSignup}
            className="p-4 sm:p-5 rounded-2xl bg-[#FFF8EF] border border-[#F5D6DF] space-y-4 animate-in fade-in"
          >
            <div className="space-y-1">
              <h4 className="text-sm font-bold text-[#29252A]">{copy.tgSignupTitle}</h4>
              <p className="text-xs text-[#5E545E]">{copy.tgSignupSubtitle}</p>
            </div>

            {mode === 'login' && (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setTgRole('CUSTOMER')}
                  className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition-all motion-reduce:transition-none ${
                    tgRole === 'CUSTOMER'
                      ? 'bg-[#FFF0F5] border-[#E85D8E] text-[#C83F72]'
                      : 'bg-white border-[#EEE6E9] text-[#5E545E]'
                  }`}
                >
                  <ShoppingBag className="w-4 h-4" />
                  {copy.roleCustomer}
                </button>
                <button
                  type="button"
                  onClick={() => setTgRole('SELLER')}
                  className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition-all motion-reduce:transition-none ${
                    tgRole === 'SELLER'
                      ? 'bg-[#FFF0F5] border-[#D99A52] text-[#70452F]'
                      : 'bg-white border-[#EEE6E9] text-[#5E545E]'
                  }`}
                >
                  <Store className="w-4 h-4" />
                  {copy.roleSeller}
                </button>
              </div>
            )}

            <div className="space-y-2">
              <Input
                label={tgRole === 'SELLER' ? copy.phoneSellerLabel : copy.phoneLabel}
                type="tel"
                placeholder="+998 90 123 45 67"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="text-base sm:text-sm min-h-[44px]"
                required={tgRole === 'SELLER'}
              />
              {webApp?.requestContact && (
                <button
                  type="button"
                  onClick={handleShareTelegramPhone}
                  className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-xl bg-white border border-[#EEE6E9] text-xs font-semibold text-[#C83F72] hover:bg-[#FFF0F5] transition-colors motion-reduce:transition-none"
                >
                  <Phone className="w-3.5 h-3.5" />
                  {copy.sharePhoneBtn}
                </button>
              )}
            </div>

            {tgRole === 'SELLER' && (
              <div className="space-y-3 pt-1">
                <Input
                  label={copy.storeNameLabel}
                  placeholder="Sweet Petals Bakery"
                  value={storeName}
                  onChange={(e) => setStoreName(e.target.value)}
                  className="text-base sm:text-sm min-h-[44px]"
                  required
                />
                <Textarea
                  label={copy.descLabel}
                  placeholder="Tortlar, pishiriqlar, shirinliklar..."
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  rows={2}
                  required
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <Input
                    label={copy.cityLabel}
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    className="text-base sm:text-sm min-h-[44px]"
                    required
                  />
                  <Input
                    label={copy.areaLabel}
                    placeholder="Toshkent shahri"
                    value={serviceArea}
                    onChange={(e) => setServiceArea(e.target.value)}
                    className="text-base sm:text-sm min-h-[44px]"
                    required
                  />
                </div>
                <Input
                  label={copy.addressLabel}
                  placeholder="Mirobod ko'chasi 14"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="text-base sm:text-sm min-h-[44px]"
                  required
                />
              </div>
            )}

            <Button
              type="submit"
              variant="primary"
              size="lg"
              isLoading={tgLoading}
              className="w-full min-h-[46px] rounded-2xl font-bold"
            >
              {copy.completeTgSignup} <ArrowRight className="w-4 h-4 ml-1.5" />
            </Button>
          </form>
        )}

        {/* Google Account Sign-In / Sign-Up Button */}
        <Button
          type="button"
          variant="outline"
          size="lg"
          isLoading={googleLoading}
          onClick={handleGoogleContinue}
          className="w-full min-h-[46px] rounded-2xl bg-white border-[#EEE6E9] hover:border-[#E85D8E] hover:bg-[#FAF8F6] text-[#29252A] font-bold transition-all duration-200 motion-reduce:transition-none"
        >
          <svg className="w-4 h-4 mr-2.5 flex-shrink-0" viewBox="0 0 24 24" aria-hidden="true">
            <path
              fill="#4285F4"
              d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
            />
            <path
              fill="#34A853"
              d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
            />
            <path
              fill="#FBBC05"
              d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
            />
            <path
              fill="#EA4335"
              d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
            />
          </svg>
          {copy.googleBtn}
        </Button>
        <p className="text-[11px] text-center text-[#817781]">{copy.googleHint}</p>
      </div>

      {position === 'top' && dividerEl}
    </div>
  );
};
