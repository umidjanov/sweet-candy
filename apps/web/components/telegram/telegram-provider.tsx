'use client';

import React, { createContext, useContext, useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { TelegramUser, TelegramWebApp } from '@/types/telegram';

interface TelegramContextType {
  isTelegramWebApp: boolean;
  initData: string;
  telegramUser: TelegramUser | null;
  webApp: TelegramWebApp | null;
  triggerHaptic: (type?: 'light' | 'medium' | 'heavy') => void;
  requestContact: () => Promise<string | null>;
}

const TelegramContext = createContext<TelegramContextType>({
  isTelegramWebApp: false,
  initData: '',
  telegramUser: null,
  webApp: null,
  triggerHaptic: () => {},
  requestContact: async () => null,
});

export const useTelegram = () => useContext(TelegramContext);

export const TelegramProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const pathname = usePathname();
  const router = useRouter();
  const [webApp, setWebApp] = useState<TelegramWebApp | null>(null);
  const [isTelegramWebApp, setIsTelegramWebApp] = useState(false);
  const [initData, setInitData] = useState('');
  const [telegramUser, setTelegramUser] = useState<TelegramUser | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const tg = window.Telegram?.WebApp;
    const hasRealTelegramContext = Boolean(
      tg &&
        ((tg.initData && tg.initData.length > 0) ||
          tg.initDataUnsafe?.user?.id ||
          (tg.platform && tg.platform !== 'unknown'))
    );

    if (tg && hasRealTelegramContext) {
      setIsTelegramWebApp(true);
      setWebApp(tg);
      setInitData(tg.initData || '');

      try {
        tg.ready();
        tg.expand();
        tg.disableVerticalSwipes?.();
        tg.setHeaderColor('#FAF8F6');
        tg.setBackgroundColor('#FAF8F6');
      } catch (e) {
        console.warn('Telegram WebApp init warning:', e);
      }

      if (tg.initDataUnsafe?.user) {
        setTelegramUser(tg.initDataUnsafe.user);
      }
    }
  }, []);

  // Sync Telegram BackButton with Next.js navigation
  useEffect(() => {
    if (!webApp || !isTelegramWebApp) return;

    try {
      if (pathname !== '/' && pathname !== '') {
        webApp.BackButton.show();
        const handleBack = () => router.back();
        webApp.BackButton.onClick(handleBack);

        return () => {
          webApp.BackButton.offClick(handleBack);
        };
      } else {
        webApp.BackButton.hide();
      }
    } catch (e) {
      console.warn('Telegram BackButton warning:', e);
    }
  }, [webApp, isTelegramWebApp, pathname, router]);

  const triggerHaptic = (type: 'light' | 'medium' | 'heavy' = 'light') => {
    try {
      if (webApp?.HapticFeedback) {
        webApp.HapticFeedback.impactOccurred(type);
      }
    } catch {
      // Ignored outside Telegram
    }
  };

  const requestContact = (): Promise<string | null> => {
    return new Promise((resolve) => {
      if (!webApp?.requestContact) {
        resolve(null);
        return;
      }

      let settled = false;
      const finish = (phone: string | null) => {
        if (settled) return;
        settled = true;
        if (webApp.offEvent) {
          webApp.offEvent('contactRequested', onContact);
        }
        resolve(phone);
      };

      const onContact = (eventData?: any) => {
        const phone =
          eventData?.responseUnsafe?.contact?.phone_number ||
          eventData?.contact?.phone_number ||
          null;
        finish(phone ? String(phone) : null);
      };

      try {
        if (webApp.onEvent) {
          webApp.onEvent('contactRequested', onContact);
        }
        webApp.requestContact((shared: boolean) => {
          if (!shared) {
            finish(null);
          } else {
            // Give event listener a brief window in case callback fires before contactRequested
            setTimeout(() => finish(null), 1500);
          }
        });
      } catch {
        finish(null);
      }
    });
  };

  return (
    <TelegramContext.Provider
      value={{
        isTelegramWebApp,
        initData,
        telegramUser,
        webApp,
        triggerHaptic,
        requestContact,
      }}
    >
      {children}
    </TelegramContext.Provider>
  );
};
