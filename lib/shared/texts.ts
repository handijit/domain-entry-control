// Every sentence a user reads, in Turkish, in one place. A program passes
// `texts` to replace any of them; `{name}` marks a value filled in (`fillText`).

const ENTRY_CONTROL_TEXTS = {
  common: {
    versionRequired:
      "Kaydın sürüm bilgisi eksik. Kaydı yeniden açıp tekrar kaydedin.",
    invalid: "Bu değer geçersiz.",
    refInvalid:
      "Kayıt başvurusu “paket.varlık” türü ve geçerli bir kimlikle verilmeli.",
    instantInvalid:
      "An ISO 8601 UTC biçiminde olmalı (ör. 2026-11-14T07:00:00.000Z).",
    limitInvalid: "Liste sınırı 1 ile {max} arasında bir tam sayı olmalı.",
  },
  points: {
    codeRequired: "Okutma noktasının kodunu yazın.",
    codeTooLong: "Nokta kodu en çok {max} karakter olabilir.",
    codeTaken:
      "Bu kod başka bir okutma noktasında kullanılıyor. Başka bir kod yazın.",
    nameRequired: "Okutma noktasının adını yazın.",
    nameTooLong: "Nokta adı en çok {max} karakter olabilir.",
    kindInvalid:
      "Nokta türü giriş ekranı, terminal, parmak izi terminali ya da elle kayıt olmalı.",
    directionInvalid: "Geçiş yönü giriş, çıkış ya da her ikisi olmalı.",
    notFound:
      "Okutma noktası bulunamadı; silinmiş olabilir. Listeyi yenileyip yeniden seçin.",
    saveFailed: "Okutma noktası kaydedilemedi. İşaretli alanları düzeltin.",
  },
  credentials: {
    kindInvalid:
      "Kimlik aracı kart, QR kod ya da terminal kullanıcı numarası olmalı.",
    kindLocked:
      "Kimlik aracının türü değiştirilemez. Bunun yerine yeni bir kimlik aracı ekleyin.",
    codeRequired: "Kart numarasını yazın.",
    userNoRequired: "Terminaldeki kullanıcı numarasını yazın.",
    codeTooLong: "Kod en çok {max} karakter olabilir.",
    qrGenerated:
      "QR kodunu program üretir; elle yazılmaz. Yeni kod için kartı yenileyin.",
    codeTaken:
      "Bu kod etkin başka bir kartta kullanılıyor. Önce o kartı pasif yapın.",
    sameCode: "Yeni kartın numarası eskisiyle aynı olamaz.",
    labelTooLong: "Etiket en çok {max} karakter olabilir.",
    activeInvalid: "Aktiflik evet ya da hayır olmalı.",
    reasonInvalid: "Neden kayıp ya da bozuk olmalı.",
    notFound:
      "Kimlik aracı bulunamadı; silinmiş olabilir. Listeyi yenileyip yeniden seçin.",
    saveFailed: "Kimlik aracı kaydedilemedi. İşaretli alanları düzeltin.",
  },
  decisions: {
    unknownCredential: "Bu kart ya da kod tanımlı değil.",
    inactiveCredential: "Bu kart pasif.",
    lostCredential: "Bu kart kayıp bildirilmiş.",
    unassignedCredential: "Bu kart bir kişiye ya da birime bağlı değil.",
    debt: "Borcu var: {amount}.",
    repeat: "Bu kart az önce okutuldu; {sec} saniye içinde ikinci geçiş yok.",
  },
  gate: {
    pointNotFound:
      "Okutma noktası bulunamadı; silinmiş olabilir. Noktayı ayarlardan yeniden seçin.",
    codeRequired: "Okunan kod boş.",
    codeTooLong: "Okunan kod en çok {max} karakter olabilir.",
    directionInvalid: "Geçiş yönü giriş ya da çıkış olmalı.",
    directionMismatch: "Bu nokta yalnız {direction} içindir.",
    sinceInvalid: "Başlangıç anı sorgu anından sonra olamaz.",
    passNotFound:
      "Geçiş kaydı bulunamadı. Kapı ekranını yenileyip yeniden seçin.",
    notDenied: "Yalnız reddedilen bir okutma aşılabilir.",
    alreadyOverridden: "Bu ret zaten aşıldı.",
    reversed: "Ters kaydı yazılmış bir okutma aşılamaz.",
    reasonRequired: "Aşma gerekçesini en az {min} karakterle yazın.",
    reasonTooLong: "Gerekçe en çok {max} karakter olabilir.",
    direction: { in: "giriş", out: "çıkış" },
  },
  passes: {
    notFound: "Geçiş kaydı bulunamadı.",
    alreadyReversed: "Bu geçişin ters kaydı zaten yazılmış.",
    reversal: "Ters kayıt yeniden ters çevrilemez.",
    reasonRequired: "Gerekçeyi en az {min} karakterle yazın.",
    atRequired: "Geçişin tarih ve saatini yazın.",
    atInFuture: "Geçiş anı şu andan sonra olamaz.",
    credentialUnassigned:
      "Bu kimlik aracı bir kişiye ya da birime bağlı değil. Önce sahibini seçin.",
    assigned: "Kod okutulduğunda tanımlı değildi; sonradan bağlandı.",
  },
  visits: {
    nameRequired: "Ziyaretçinin adını yazın.",
    nameTooLong: "Ziyaretçi adı en çok {max} karakter olabilir.",
    relationTooLong: "Yakınlık en çok {max} karakter olabilir.",
    plateInvalid:
      "Plaka yalnız harf, rakam, boşluk ve tire içerebilir (ör. 34 ABC 123).",
    leftBeforeEntered: "Çıkış anı giriş anından önce olamaz.",
    alreadyLeft: "Ziyaretçinin çıkışı zaten yazılmış.",
    notFound:
      "Ziyaret kaydı bulunamadı; silinmiş olabilir. Listeyi yenileyip yeniden seçin.",
    saveFailed: "Ziyaret kaydedilemedi. İşaretli alanları düzeltin.",
  },
  imports: {
    codeRequired: "Kart numarası ya da kod boş.",
    whenInvalid:
      "Tarih ve saat okunamadı. Tarih GG.AA.YYYY ya da YYYY-AA-GG, saat SS:DD biçiminde olmalı.",
    directionInvalid: "Yön okunamadı: “{value}” (giriş ya da çıkış olmalı).",
    resultInvalid: "Sonuç okunamadı: “{value}” (geçti ya da ret olmalı).",
    pointUnknown: "“{value}” kodlu okutma noktası yok.",
    pointRequired:
      "Dosyada nokta sütunu yok. İçe aktarırken dosyanın geldiği noktayı seçin.",
    directionUnknown:
      "Nokta iki yönlü ve dosyada yön yok; satır geçişin yönüne göre giriş ya da çıkış sayıldı.",
    duplicate: "Bu geçiş daha önce içe aktarılmış; atlandı.",
    deviceDenied: "Cihaz reddetti.",
    undoReversed: "Bu geçişin ters kaydı zaten yazılmış.",
  },
};

/** The module's sentences. */
type EntryControlTexts = {
  readonly [Group in keyof typeof ENTRY_CONTROL_TEXTS]: {
    readonly [
      Key in keyof (typeof ENTRY_CONTROL_TEXTS)[Group]
    ]: (typeof ENTRY_CONTROL_TEXTS)[Group][Key] extends string
      ? string
      : { readonly in: string; readonly out: string };
  };
};

/** Any of the sentences replaced, group by group. */
type EntryControlTextOverrides = {
  readonly [Group in keyof EntryControlTexts]?: Partial<
    EntryControlTexts[Group]
  >;
};

/** The sentences with a program's replacements over them. */
const mergeEntryControlTexts = (
  overrides: EntryControlTextOverrides = {}
): EntryControlTexts => {
  const merged: Record<string, Record<string, unknown>> = {};
  for (const [group, sentences] of Object.entries(ENTRY_CONTROL_TEXTS))
    merged[group] = {
      ...sentences,
      ...(overrides[group as keyof EntryControlTexts] as Record<
        string,
        unknown
      >),
    };
  return merged as EntryControlTexts;
};

/** A sentence with its `{name}` marks filled in; a mark without a value stays as it is. */
const fillText = (
  text: string,
  values: Readonly<Record<string, string | number>>
): string =>
  text.replace(/\{(\w+)\}/g, (mark, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : mark
  );

export { ENTRY_CONTROL_TEXTS, fillText, mergeEntryControlTexts };
export type { EntryControlTextOverrides, EntryControlTexts };
