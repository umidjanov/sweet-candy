export type BotRole = 'ADMIN' | 'SELLER' | 'CUSTOMER' | 'GUEST';

type ReplyKeyboardButton = { text: string; web_app?: { url: string } };

function withReplyKeyboardOptions(keyboard: ReplyKeyboardButton[][]) {
  return {
    keyboard,
    resize_keyboard: true,
    one_time_keyboard: false,
    is_persistent: true,
    input_field_placeholder: 'Kerakli bo‘limni tanlang...',
  };
}

export function buildRoleMainKeyboard(role: BotRole, webAppUrl: string) {
  switch (role) {
    case 'ADMIN':
      return withReplyKeyboardOptions([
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
      ]);

    case 'SELLER':
      return withReplyKeyboardOptions([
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
      ]);

    case 'CUSTOMER':
      return withReplyKeyboardOptions([
        [{ text: '🍰 Shirinliklar' }, { text: '💰 Narxlar' }],
        [
          { text: '📦 Buyurtmalarim' },
          { text: '🛒 Savatcha', web_app: { url: `${webAppUrl}/cart` } },
        ],
        [
          { text: '🚀 Saytni ochish', web_app: { url: webAppUrl } },
          { text: '👤 Profilim', web_app: { url: `${webAppUrl}/account/profile` } },
        ],
      ]);

    case 'GUEST':
    default:
      return withReplyKeyboardOptions([
        [{ text: '🍰 Shirinliklar' }, { text: '💰 Narxlar' }],
        [{ text: '📦 Buyurtmalarim' }, { text: '👨‍🍳 Qandolatchi kabineti' }],
        [{ text: '🌐 Saytni ochish & Login' }],
      ]);
  }
}

export function buildProductsKeyboard(webAppUrl: string) {
  return withReplyKeyboardOptions([
    [
      { text: '🛍️ To‘liq katalog (Sayt)', web_app: { url: `${webAppUrl}/explore` } },
      { text: '💰 Narxlarni ko‘rish' },
    ],
    [
      { text: '🛒 Savatcha', web_app: { url: `${webAppUrl}/cart` } },
      { text: '⬅️ Ortga qaytish' },
    ],
  ]);
}

export function buildPricesKeyboard() {
  return withReplyKeyboardOptions([
    [{ text: '📉 Eng arzonidan' }, { text: '📈 Eng qimmatidan' }],
    [{ text: '💵 Narx belgilash' }, { text: '⬅️ Ortga qaytish' }],
  ]);
}

export function buildOrdersKeyboard(webAppUrl: string, role: BotRole) {
  if (role === 'SELLER') {
    return withReplyKeyboardOptions([
      [
        { text: '📋 Buyurtmalarni ochish (Sayt)', web_app: { url: `${webAppUrl}/seller/orders` } },
        { text: '📊 Sotuvchi Paneli', web_app: { url: `${webAppUrl}/seller/dashboard` } },
      ],
      [
        { text: '➕ Shirinlik qo‘shish', web_app: { url: `${webAppUrl}/seller/products/new` } },
        { text: '⬅️ Ortga qaytish' },
      ],
    ]);
  }

  return withReplyKeyboardOptions([
    [
      { text: '📜 Oldingi buyurtmalar' },
      { text: '📋 Buyurtmalarimni ochish', web_app: { url: `${webAppUrl}/account/orders` } },
    ],
    [
      { text: '🛒 Yangi buyurtma', web_app: { url: `${webAppUrl}/explore` } },
      { text: '⬅️ Ortga qaytish' },
    ],
  ]);
}

export function buildSellerSubKeyboard(webAppUrl: string) {
  return withReplyKeyboardOptions([
    [
      { text: '📊 Sotuvchi Paneli', web_app: { url: `${webAppUrl}/seller/dashboard` } },
      { text: '➕ Shirinlik qo‘shish', web_app: { url: `${webAppUrl}/seller/products/new` } },
    ],
    [
      { text: '📥 Kelgan buyurtmalar' },
      { text: '⬅️ Ortga qaytish' },
    ],
  ]);
}

export function buildSiteLoginKeyboard(webAppUrl: string) {
  return withReplyKeyboardOptions([
    [
      { text: '🚀 Saytni ochish', web_app: { url: webAppUrl } },
      { text: '🔐 Login (Kirish)', web_app: { url: `${webAppUrl}/login` } },
    ],
    [
      { text: '📝 Ro‘yxatdan o‘tish', web_app: { url: `${webAppUrl}/register` } },
      { text: '⬅️ Ortga qaytish' },
    ],
  ]);
}
