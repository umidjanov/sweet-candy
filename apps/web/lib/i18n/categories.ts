import type { Language } from './index';

interface CategoryCopy {
  name: string;
  description: string;
}

const CATEGORY_TRANSLATIONS: Record<string, Record<Language, CategoryCopy>> = {
  cakes: {
    uz: {
      name: 'Tortlar',
      description: 'Tug‘ilgan kun, to‘y va maxsus bayramlar uchun qo‘lda tayyorlangan tortlar',
    },
    ru: {
      name: 'Торты',
      description: 'Авторские, праздничные, свадебные и домашние торты на заказ',
    },
    en: {
      name: 'Cakes',
      description: 'Artisanal, birthday, wedding, and handcrafted custom cakes',
    },
  },
  'birthday-cakes': {
    uz: {
      name: 'Tug‘ilgan kun tortlari',
      description: 'Quvonchli bayram va tug‘ilgan kunlar uchun maxsus tortlar',
    },
    ru: {
      name: 'Торты на день рождения',
      description: 'Яркие и вкусные праздничные торты ко дню рождения',
    },
    en: {
      name: 'Birthday Cakes',
      description: 'Fun and celebratory birthday cakes',
    },
  },
  'wedding-cakes': {
    uz: {
      name: 'To‘y tortlari',
      description: 'Hashamatli ko‘p qavatli nikoh va to‘y tortlari',
    },
    ru: {
      name: 'Свадебные торты',
      description: 'Элегантные многоярусные свадебные торты',
    },
    en: {
      name: 'Wedding Cakes',
      description: 'Elegant layered wedding centerpieces',
    },
  },
  'chocolate-cakes': {
    uz: {
      name: 'Shokoladli tortlar',
      description: 'Qora shokolad, ganash va boy shokolad ta’midagi tortlar',
    },
    ru: {
      name: 'Шоколадные торты',
      description: 'Насыщенный шоколад, ганаш и нежный брауни-бисквит',
    },
    en: {
      name: 'Chocolate Cakes',
      description: 'Rich fudge, ganache, and dark chocolate delights',
    },
  },
  'fruit-cakes': {
    uz: {
      name: 'Mevali tortlar',
      description: 'Yangi rezavorlar, sitrus va mavsumiy mevali tortlar',
    },
    ru: {
      name: 'Фруктовые торты',
      description: 'Лёгкие торты со свежими ягодами, цитрусами и фруктами',
    },
    en: {
      name: 'Fruit Cakes',
      description: 'Fresh berries, citrus, and seasonal fruit cakes',
    },
  },
  'custom-cakes': {
    uz: {
      name: 'Buyurtma asosida tortlar',
      description: 'Individual dizayn, yozuv va foto-dekorli tortlar',
    },
    ru: {
      name: 'Торты на заказ',
      description: 'Индивидуальный дизайн, надписи, топперы и фото-торты',
    },
    en: {
      name: 'Custom Cakes',
      description: 'Personalized designs, toppers, and photo cakes',
    },
  },
  sweets: {
    uz: {
      name: 'Shirinliklar',
      description: 'Kapkeklar, makaronlar, pechenye, ponchik va shirin pishiriqlar',
    },
    ru: {
      name: 'Сладости',
      description: 'Капкейки, макаронс, печенье, пончики и домашняя выпечка',
    },
    en: {
      name: 'Sweets',
      description: 'Cupcakes, macarons, cookies, donuts and sweet bites',
    },
  },
  cupcakes: {
    uz: {
      name: 'Kapkeklar',
      description: 'Mayin kremli bezakli kichik shirin kekscha va kapkeklar',
    },
    ru: {
      name: 'Капкейки',
      description: 'Нежные мини-кексы с воздушной кремовой шапочкой',
    },
    en: {
      name: 'Cupcakes',
      description: 'Swirled frosting on moist miniature cakes',
    },
  },
  cookies: {
    uz: {
      name: 'Pechenyeler',
      description: 'Qarsildoq va yumshoq uy sharoitidagi pechenyeler',
    },
    ru: {
      name: 'Печенье',
      description: 'Хрустящее и мягкое домашнее печенье',
    },
    en: {
      name: 'Cookies',
      description: 'Crisp & chewy artisan cookies',
    },
  },
  brownies: {
    uz: {
      name: 'Brauni',
      description: 'Mayin shokoladli brauni va blondi bo‘laklari',
    },
    ru: {
      name: 'Брауни',
      description: 'Сочные шоколадные квадратики брауни и блонди',
    },
    en: {
      name: 'Brownies',
      description: 'Fudgy chocolate squares and blondies',
    },
  },
  cheesecakes: {
    uz: {
      name: 'Chizkeyklar',
      description: 'Nyu-York, Bask va mevali chizkeyklar',
    },
    ru: {
      name: 'Чизкейки',
      description: 'Нью-Йорк, баскский чизкейк и ягодные чизкейки',
    },
    en: {
      name: 'Cheesecakes',
      description: 'New York style, Basque, and fruit swirl cheesecakes',
    },
  },
  donuts: {
    uz: {
      name: 'Ponchiklar',
      description: 'Glazurli, nachinkali va yangi pishirilgan ponchiklar',
    },
    ru: {
      name: 'Пончики',
      description: 'Глазированные и с нежной начинкой донатсы',
    },
    en: {
      name: 'Donuts',
      description: 'Glazed, filled, and ring donuts',
    },
  },
  macarons: {
    uz: {
      name: 'Makaronlar',
      description: 'Bodom unidan tayyorlangan nozik fransuz makaronlari',
    },
    ru: {
      name: 'Макаронс',
      description: 'Нежные французские миндальные пирожные макарон',
    },
    en: {
      name: 'Macarons',
      description: 'Delicate Parisian almond meringue shells',
    },
  },
  waffles: {
    uz: {
      name: 'Vaflilar',
      description: 'Rezavor meva va siropli Belgiya vaflilari',
    },
    ru: {
      name: 'Вафли',
      description: 'Бельгийские вафли с ягодами и сиропами',
    },
    en: {
      name: 'Waffles',
      description: 'Belgian waffles with berries and syrups',
    },
  },
  'traditional-sweets': {
    uz: {
      name: 'Milliy shirinliklar',
      description: 'Paxlava, chak-chak, novvot va an’anaviy shirinliklar',
    },
    ru: {
      name: 'Восточные и национальные сладости',
      description: 'Пахлава, чак-чак, нават и традиционные угощения',
    },
    en: {
      name: 'Traditional Sweets',
      description: 'Baklava, Chak-chak, Navat, and regional specialties',
    },
  },
  desserts: {
    uz: {
      name: 'Desertlar',
      description: 'Tiramisu, puddinglar, desert boks va salqin shirinliklar',
    },
    ru: {
      name: 'Десерты',
      description: 'Тирамису, пудинги, десертные боксы и нежные муссы',
    },
    en: {
      name: 'Desserts',
      description: 'Tiramisu, puddings, dessert boxes, and chilled delights',
    },
  },
  tiramisu: {
    uz: {
      name: 'Tiramisu',
      description: 'Qahva va maskarpone kremi bilan italyan tiramisusi',
    },
    ru: {
      name: 'Тирамису',
      description: 'Классический итальянский десерт с кофе и маскарпоне',
    },
    en: {
      name: 'Tiramisu',
      description: 'Italian coffee-soaked ladyfingers & mascarpone',
    },
  },
  puddings: {
    uz: {
      name: 'Puddinglar',
      description: 'Mayin sutli puddinglar, chia va parfe desertlari',
    },
    ru: {
      name: 'Пудинги',
      description: 'Нежные кремовые пудинги, чиа-боулы и парфе',
    },
    en: {
      name: 'Puddings',
      description: 'Silky custards, chia bowls, and parfaits',
    },
  },
  'ice-cream': {
    uz: {
      name: 'Muzqaymoq va sorbetlar',
      description: 'Uy sharoitidagi gelato, muzqaymoq va mevali sorbetlar',
    },
    ru: {
      name: 'Мороженое и сорбеты',
      description: 'Домашнее джелато, крафтовое мороженое и фруктовые сорбеты',
    },
    en: {
      name: 'Ice Cream & Sorbets',
      description: 'Homemade gelato, craft ice cream, and fruit sorbets',
    },
  },
  'dessert-boxes': {
    uz: {
      name: 'Desert bokslar (Sovg‘a to‘plamlari)',
      description: 'Bayram va sovg‘a uchun saralangan shirinliklar to‘plami',
    },
    ru: {
      name: 'Десертные боксы',
      description: 'Подарочные наборы из отборных сладостей и десертов',
    },
    en: {
      name: 'Dessert Boxes',
      description: 'Curated gift boxes with assorted confectionery',
    },
  },
  'other-food': {
    uz: {
      name: 'Boshqa mahsulotlar',
      description: 'Mazzali pishiriqlar, uy murabbolari, siroplar va gazaklar',
    },
    ru: {
      name: 'Другая выпечка',
      description: 'Домашняя несладкая выпечка, варенье, сиропы и угощения',
    },
    en: {
      name: 'Other Food',
      description: 'Savoury pastries, homemade jams, syrups, and specialty snacks',
    },
  },
};

export function getLocalizedCategory(
  cat: { slug?: string; name?: string; description?: string; desc?: string },
  lang: Language
): { name: string; description: string } {
  const slug = String(cat.slug || '').toLowerCase();
  const mapped = CATEGORY_TRANSLATIONS[slug]?.[lang];
  if (mapped) return mapped;
  return {
    name: cat.name || '',
    description: cat.description || cat.desc || '',
  };
}
