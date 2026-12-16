'use client';

import React, { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  CheckCircle2,
  AlertCircle,
  Send,
  ArrowRight,
  Store,
  Loader2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { apiClient } from '@/lib/api';
import { useAuth, User } from '@/lib/auth-context';
import { useTelegram } from '@/components/telegram/telegram-provider';
import { useTranslation } from '@/lib/i18n';

function GoogleCompleteContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const code = searchParams?.get('code') || '';
  const pendingToken = searchParams?.get('pending') || '';

  const { completeAuthSession } = useAuth();
  const { initData } = useTelegram();
  const { lang } = useTranslation();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [doneData, setDoneData] = useState<{
    user: User;
    telegramLinked: boolean;
    botUrl: string;
    redirect: string;
  } | null>(null);

  const [pendingProfile, setPendingProfile] = useState<{
    email: string;
    firstName: string;
    lastName: string;
    telegramLinked: boolean;
  } | null>(null);

  const [sellerForm, setSellerForm] = useState({
    phone: '',
    storeName: '',
    description: '',
    city: 'Tashkent',
    address: '',
    serviceArea: '',
    publicPhone: '',
  });
  const [submittingSeller, setSubmittingSeller] = useState(false);

  const copy = {
    uz: {
      processing: 'Google hisobingiz tasdiqlanmoqda...',
      successTitle: 'Google bilan muvaffaqiyatli kirdingiz!',
      tgLinked: '✅ Telegram botingiz avtomatik ulandi va rolingizga mos menyu yuborildi!',
      tgLinkPrompt:
        'Buyurtma holatlari va Yandex yetkazib berish havolasini Telegramda olish uchun botni 1 tugma bilan ulang:',
      linkBotBtn: 'Telegram botga ulash',
      openBotBtn: 'Telegram botga qaytish',
      continueSiteBtn: 'Saytda davom etish',
      sellerTitle: 'Do‘kon ma’lumotlarini kiriting',
      sellerSubtitle: 'Google hisobingiz tasdiqlandi. Endi qandolatchilik do‘koningizni yakunlang:',
      submitSellerBtn: 'Do‘konni ochish va botni ulash',
      backLogin: 'Kirish sahifasiga qaytish',
    },
    ru: {
      processing: 'Подтверждение аккаунта Google...',
      successTitle: 'Вход через Google выполнен!',
      tgLinked: '✅ Telegram-бот автоматически подключён и меню настроено под вашу роль!',
      tgLinkPrompt:
        'Подключите Telegram-бот в 1 клик, чтобы получать статусы заказов и ссылку Yandex доставки:',
      linkBotBtn: 'Подключить Telegram-бот',
      openBotBtn: 'Вернуться в Telegram-бот',
      continueSiteBtn: 'Перейти на сайт',
      sellerTitle: 'Заполните данные магазина',
      sellerSubtitle: 'Google-аккаунт подтверждён. Укажите информацию о вашей кондитерской:',
      submitSellerBtn: 'Открыть магазин и подключить бот',
      backLogin: 'Вернуться ко входу',
    },
    en: {
      processing: 'Verifying your Google account...',
      successTitle: 'Signed in with Google!',
      tgLinked: '✅ Your Telegram bot has been linked automatically with your role menu!',
      tgLinkPrompt:
        'Connect the Telegram bot in 1 tap to receive live order updates and Yandex delivery links:',
      linkBotBtn: 'Connect Telegram Bot',
      openBotBtn: 'Open Telegram Bot',
      continueSiteBtn: 'Continue to Website',
      sellerTitle: 'Complete Your Bakery Profile',
      sellerSubtitle: 'Google account verified. Add your store details to finish:',
      submitSellerBtn: 'Create Store & Link Bot',
      backLogin: 'Back to Sign In',
    },
  }[lang];

  useEffect(() => {
    let active = true;

    async function run() {
      if (code) {
        try {
          const res = await apiClient<{
            user: User;
            accessToken: string;
            telegramLinked: boolean;
            botUrl: string;
            redirect: string;
          }>('/auth/google/exchange', {
            method: 'POST',
            body: JSON.stringify({
              code,
              telegramInitData: initData || undefined,
            }),
          });
          if (!active) return;
          completeAuthSession(res.user, res.accessToken);
          setDoneData({
            user: res.user,
            telegramLinked: res.telegramLinked,
            botUrl: res.botUrl,
            redirect:
              res.user.role === 'ADMIN'
                ? '/admin'
                : res.user.role === 'SELLER'
                  ? '/seller/dashboard'
                  : res.redirect || '/',
          });
        } catch (err: unknown) {
          if (active) setError(err instanceof Error ? err.message : 'Google exchange error');
        } finally {
          if (active) setLoading(false);
        }
        return;
      }

      if (pendingToken) {
        try {
          const res = await apiClient<{
            email: string;
            firstName: string;
            lastName: string;
            telegramLinked: boolean;
          }>(`/auth/google/pending?token=${encodeURIComponent(pendingToken)}`);
          if (!active) return;
          setPendingProfile(res);
        } catch (err: unknown) {
          if (active) setError(err instanceof Error ? err.message : 'Invalid Google session');
        } finally {
          if (active) setLoading(false);
        }
        return;
      }

      setError('Google avtorizatsiya kodi topilmadi.');
      setLoading(false);
    }

    void run();
    return () => {
      active = false;
    };
  }, [code, pendingToken, initData, completeAuthSession]);

  const handleCompleteSeller = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmittingSeller(true);
    try {
      const res = await apiClient<{
        user: User;
        accessToken: string;
        telegramLinked: boolean;
        botUrl: string;
      }>('/auth/google/complete-seller', {
        method: 'POST',
        body: JSON.stringify({
          pendingToken,
          ...sellerForm,
          telegramInitData: initData || undefined,
        }),
      });
      completeAuthSession(res.user, res.accessToken);
      setPendingProfile(null);
      setDoneData({
        user: res.user,
        telegramLinked: res.telegramLinked,
        botUrl: res.botUrl,
        redirect: '/seller/dashboard',
      });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Do‘konni saqlashda xatolik');
    } finally {
      setSubmittingSeller(false);
    }
  };

  if (loading) {
    return (
      <div className="w-full max-w-md bg-white rounded-3xl border border-[#EEE6E9] shadow-card p-8 text-center space-y-4">
        <Loader2 className="w-10 h-10 text-[#E85D8E] animate-spin mx-auto" />
        <p className="text-sm font-semibold text-[#29252A]">{copy.processing}</p>
      </div>
    );
  }

  if (error && !pendingProfile) {
    return (
      <div className="w-full max-w-md bg-white rounded-3xl border border-[#EEE6E9] shadow-card p-8 text-center space-y-5">
        <div className="w-14 h-14 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center mx-auto">
          <AlertCircle className="w-7 h-7" />
        </div>
        <p className="text-sm font-semibold text-rose-700">{error}</p>
        <Link href="/login" className="block">
          <Button variant="primary" className="w-full min-h-[44px] rounded-2xl">
            {copy.backLogin}
          </Button>
        </Link>
      </div>
    );
  }

  if (pendingProfile) {
    return (
      <div className="w-full max-w-lg bg-white rounded-3xl border border-[#EEE6E9] shadow-card p-6 sm:p-10 space-y-6">
        <div className="text-center space-y-2">
          <div className="w-12 h-12 rounded-2xl bg-[#FFF8EF] text-[#D99A52] flex items-center justify-center mx-auto">
            <Store className="w-6 h-6" />
          </div>
          <h1 className="text-2xl font-black text-[#29252A]">{copy.sellerTitle}</h1>
          <p className="text-xs text-[#5E545E]">{copy.sellerSubtitle}</p>
          <p className="text-xs font-bold text-[#C83F72]">
            {pendingProfile.firstName} {pendingProfile.lastName} ({pendingProfile.email})
          </p>
        </div>

        {error && (
          <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center gap-2">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleCompleteSeller} className="space-y-4">
          <Input
            label="Telefon raqami"
            type="tel"
            placeholder="+998 90 123 45 67"
            value={sellerForm.phone}
            onChange={(e) => setSellerForm((p) => ({ ...p, phone: e.target.value }))}
            className="text-base sm:text-sm min-h-[44px]"
            required
          />
          <Input
            label="Do‘kon nomi"
            placeholder="Sweet Petals Bakery"
            value={sellerForm.storeName}
            onChange={(e) => setSellerForm((p) => ({ ...p, storeName: e.target.value }))}
            className="text-base sm:text-sm min-h-[44px]"
            required
          />
          <Textarea
            label="Do‘kon tavsifi"
            placeholder="Tortlar, pishiriqlar, shirinliklar..."
            value={sellerForm.description}
            onChange={(e) => setSellerForm((p) => ({ ...p, description: e.target.value }))}
            rows={3}
            required
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Shahar"
              value={sellerForm.city}
              onChange={(e) => setSellerForm((p) => ({ ...p, city: e.target.value }))}
              className="text-base sm:text-sm min-h-[44px]"
              required
            />
            <Input
              label="Xizmat hududi"
              placeholder="Toshkent shahri"
              value={sellerForm.serviceArea}
              onChange={(e) => setSellerForm((p) => ({ ...p, serviceArea: e.target.value }))}
              className="text-base sm:text-sm min-h-[44px]"
              required
            />
          </div>
          <Input
            label="Do‘kon manzili"
            placeholder="14 Mirobod ko'chasi, Toshkent"
            value={sellerForm.address}
            onChange={(e) => setSellerForm((p) => ({ ...p, address: e.target.value }))}
            className="text-base sm:text-sm min-h-[44px]"
            required
          />

          <Button
            type="submit"
            variant="caramel"
            size="lg"
            isLoading={submittingSeller}
            className="w-full min-h-[46px] rounded-2xl font-bold"
          >
            {copy.submitSellerBtn} <ArrowRight className="w-4 h-4 ml-1.5" />
          </Button>
        </form>
      </div>
    );
  }

  if (doneData) {
    return (
      <div className="w-full max-w-md bg-white rounded-3xl border border-[#EEE6E9] shadow-card p-8 text-center space-y-6">
        <div className="w-16 h-16 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto">
          <CheckCircle2 className="w-8 h-8" />
        </div>

        <div className="space-y-2">
          <h1 className="text-2xl font-black text-[#29252A]">{copy.successTitle}</h1>
          <p className="text-sm font-semibold text-[#5E545E]">
            {doneData.user.firstName} {doneData.user.lastName}
            {doneData.user.email ? ` • ${doneData.user.email}` : ''}
          </p>
        </div>

        {doneData.telegramLinked ? (
          <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold">
            {copy.tgLinked}
          </div>
        ) : (
          <div className="p-4 rounded-2xl bg-[#FFF8EF] border border-[#F5D6DF] text-left space-y-3">
            <p className="text-xs font-semibold text-[#29252A]">{copy.tgLinkPrompt}</p>
            <a href={doneData.botUrl} target="_blank" rel="noopener noreferrer" className="block">
              <Button variant="primary" size="md" className="w-full min-h-[44px] rounded-xl bg-[#229ED9] hover:bg-[#1b86ba]">
                <Send className="w-4 h-4 mr-2" /> {copy.linkBotBtn}
              </Button>
            </a>
          </div>
        )}

        <div className="flex flex-col gap-2.5">
          <Button
            variant="primary"
            size="lg"
            onClick={() => router.push(doneData.redirect)}
            className="w-full min-h-[46px] rounded-2xl font-bold"
          >
            {copy.continueSiteBtn} <ArrowRight className="w-4 h-4 ml-1.5" />
          </Button>
          {doneData.telegramLinked && (
            <a href={doneData.botUrl} target="_blank" rel="noopener noreferrer" className="block">
              <Button variant="outline" size="md" className="w-full min-h-[44px] rounded-2xl">
                <Send className="w-4 h-4 mr-2 text-[#229ED9]" /> {copy.openBotBtn}
              </Button>
            </a>
          )}
        </div>
      </div>
    );
  }

  return null;
}

export default function GoogleCompletePage() {
  return (
    <div className="min-h-[calc(100vh-16rem)] flex items-center justify-center p-4 sm:p-6 py-12">
      <Suspense fallback={<div className="text-sm text-[#817781]">Yuklanmoqda...</div>}>
        <GoogleCompleteContent />
      </Suspense>
    </div>
  );
}
