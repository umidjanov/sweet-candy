export type BotRole = 'ADMIN' | 'SELLER' | 'CUSTOMER' | 'GUEST';

export function buildRoleMainKeyboard(role: BotRole, webAppUrl: string) {
  switch (role) {
    case 'ADMIN':
      return {
        keyboard: [
          [
            { text: '🛡️ Admin Panel', web_app: { url: `${webAppUrl}/admin` } },
            { text: '📊 Platforma statistikasi' },
          ],
          [
            { text: '👨‍🍳 Sotuvchilarni tekshirish' },
            { text: '📦 Barcha buyurtmalar' },
          ],
          [
            { text: '🚩 Shikoyatlar' },
            { text: '👥 Foydalanuvchilar', web_app: { url: `${webAppUrl}/admin/users` } },
          ],
          [
            { text: '🍰 Shirinliklar' },
            { text: '💰 Narxlar' },
          ],
        ],
        resize_keyboard: true,
        is_persistent: true,
      };

    case 'SELLER':
      return {
        keyboard: [
          [
            { text: '📥 Kelgan buyurtmalar' },
            { text: '➕ Shirinlik qo‘shish', web_app: { url: `${webAppUrl}/seller/products/new` } },
          ],
          [
            { text: '📊 Sotuvchi Paneli', web_app: { url: `${webAppUrl}/seller/dashboard` } },
            { text: '🧁 Do‘kon shirinliklari', web_app: { url: `${webAppUrl}/seller/products` } },
          ],
          [
            { text: '🍰 Katalog & Narxlar' },
            { text: '🌐 Saytni ochish', web_app: { url: webAppUrl } },
          ],
        ],
        resize_keyboard: true,
        is_persistent: true,
      };

    case 'CUSTOMER':
      return {
        keyboard: [
          [{ text: '🍰 Shirinliklar' }, { text: '💰 Narxlar' }],
          [
            { text: '📦 Buyurtmalarim' },
            { text: '🛒 Savatcha', web_app: { url: `${webAppUrl}/cart` } },
          ],
          [
            { text: '🚀 Saytni ochish', web_app: { url: webAppUrl } },
            { text: '👤 Profilim', web_app: { url: `${webAppUrl}/account/profile` } },
          ],
        ],
        resize_keyboard: true,
        is_persistent: true,
      };

    case 'GUEST':
    default:
      return {
        keyboard: [
          [{ text: '🍰 Shirinliklar' }, { text: '💰 Narxlar' }],
          [{ text: '📦 Buyurtmalarim' }, { text: '👨‍🍳 Qandolatchi kabineti' }],
          [{ text: '🌐 Saytni ochish & Login' }],
        ],
        resize_keyboard: true,
        is_persistent: true,
      };
  }
}

export function buildProductsKeyboard(webAppUrl: string) {
  return {
    keyboard: [
      [
        { text: '🛍️ To‘liq katalog (Sayt)', web_app: { url: `${webAppUrl}/explore` } },
        { text: '💰 Narxlarni ko‘rish' },
      ],
      [
        { text: '🛒 Savatcha', web_app: { url: `${webAppUrl}/cart` } },
        { text: '⬅️ Ortga qaytish' },
      ],
    ],
    resize_keyboard: true,
    is_persistent: true,
  };
}

export function buildPricesKeyboard() {
  return {
    keyboard: [
      [{ text: '📉 Eng arzonidan' }, { text: '📈 Eng qimmatidan' }],
      [{ text: '💵 Narx belgilash' }, { text: '⬅️ Ortga qaytish' }],
    ],
    resize_keyboard: true,
    is_persistent: true,
  };
}

export function buildOrdersKeyboard(webAppUrl: string, role: BotRole) {
  if (role === 'SELLER') {
    return {
      keyboard: [
        [
          { text: '📋 Buyurtmalarni ochish (Sayt)', web_app: { url: `${webAppUrl}/seller/orders` } },
          { text: '📊 Sotuvchi Paneli', web_app: { url: `${webAppUrl}/seller/dashboard` } },
        ],
        [
          { text: '➕ Shirinlik qo‘shish', web_app: { url: `${webAppUrl}/seller/products/new` } },
          { text: '⬅️ Ortga qaytish' },
        ],
      ],
      resize_keyboard: true,
      is_persistent: true,
    };
  }

  return {
    keyboard: [
      [
        { text: '📋 Buyurtmalarimni ochish', web_app: { url: `${webAppUrl}/account/orders` } },
        { text: '🛒 Yangi buyurtma', web_app: { url: `${webAppUrl}/explore` } },
      ],
      [
        { text: '🛍️ Savatcha', web_app: { url: `${webAppUrl}/cart` } },
        { text: '⬅️ Ortga qaytish' },
      ],
    ],
    resize_keyboard: true,
    is_persistent: true,
  };
}

export function buildSellerSubKeyboard(webAppUrl: string) {
  return {
    keyboard: [
      [
        { text: '📊 Sotuvchi Paneli', web_app: { url: `${webAppUrl}/seller/dashboard` } },
        { text: '➕ Shirinlik qo‘shish', web_app: { url: `${webAppUrl}/seller/products/new` } },
      ],
      [
        { text: '📥 Kelgan buyurtmalar' },
        { text: '⬅️ Ortga qaytish' },
      ],
    ],
    resize_keyboard: true,
    is_persistent: true,
  };
}

export function buildSiteLoginKeyboard(webAppUrl: string) {
  return {
    keyboard: [
      [
        { text: '🚀 Saytni ochish', web_app: { url: webAppUrl } },
        { text: '🔐 Login (Kirish)', web_app: { url: `${webAppUrl}/login` } },
      ],
      [
        { text: '📝 Ro‘yxatdan o‘tish', web_app: { url: `${webAppUrl}/register` } },
        { text: '⬅️ Ortga qaytish' },
      ],
    ],
    resize_keyboard: true,
    is_persistent: true,
  };
}
