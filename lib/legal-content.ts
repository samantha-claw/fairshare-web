// #21 - the Privacy Policy and Terms of Use the user approved, in both locales.
//
// The wording here is the approved copy, verbatim. It is data rather than message-catalog entries
// because these two pages are the whole document: nothing else in the app reuses a sentence from
// them, and keeping them out of messages/*.json keeps a legal revision from touching every catalog
// check in the suite. Only two things were changed for publication: the "DRAFT v2" heading is gone,
// and each document carries its last-updated line.

export type LegalLocale = "en" | "ar";

export interface LegalSection {
  heading: string;
  paragraphs: string[];
  items: string[];
}

export interface LegalDocument {
  title: string;
  intro: string[];
  sections: LegalSection[];
}

/** The line the user specified, in each locale. */
export const LAST_UPDATED: Record<LegalLocale, string> = {
  en: "Last updated: December 2026",
  ar: "آخر تحديث: ديسمبر 2026",
};

export const legalContent: Record<"privacy" | "terms", Record<LegalLocale, LegalDocument>> = {
  "privacy": {
    "en": {
      "title": "Privacy Policy",
      "intro": [
        "FairShare is an expense-splitting app that helps groups track shared costs and settle up. This policy explains what information we collect, how we use it, and the choices you have."
      ],
      "sections": [
        {
          "heading": "Information we collect",
          "paragraphs": [],
          "items": [
            "Account information: your email address, username, display name, and profile photo.",
            "Content you create: groups, group members, expenses, how expenses are split, settlements, friendships, and activity history.",
            "Preferences: language and display settings."
          ]
        },
        {
          "heading": "How we use your information",
          "paragraphs": [],
          "items": [
            "To provide the service: signing you in, showing your groups, calculating balances, and helping you settle up.",
            "To keep the service secure and working properly.",
            "We do **not** sell your personal information, and we do not use it for advertising."
          ]
        },
        {
          "heading": "Sharing",
          "paragraphs": [],
          "items": [
            "Your profile is private by default. Other users can find you only by your exact username, or if you choose to make your profile public.",
            "Members of a group you belong to can see your display name, profile photo, and the expenses and balances shared within that group.",
            "We share information only as needed to operate the service, or where required by law."
          ]
        },
        {
          "heading": "Data security",
          "paragraphs": [],
          "items": [
            "We use industry-standard security measures, including encryption in transit and strict access controls, so that only authorised users can access the data they are entitled to see."
          ]
        },
        {
          "heading": "Your choices",
          "paragraphs": [],
          "items": [
            "You can update your profile at any time.",
            "You can leave a group once your balance in it is settled.",
            "You can request deletion of your account. When an account is deleted, personal information is removed; records shared with a group may be retained in anonymised form so that other members' balances remain correct."
          ]
        },
        {
          "heading": "Changes to this policy",
          "paragraphs": [],
          "items": [
            "We may update this policy from time to time. Material changes will be announced in the app."
          ]
        },
        {
          "heading": "Contact",
          "paragraphs": [],
          "items": [
            "For privacy questions, contact us through the app."
          ]
        }
      ]
    },
    "ar": {
      "title": "سياسة الخصوصية",
      "intro": [
        "FairShare تطبيق لتقسيم المصروفات يساعد المجموعات على تتبّع التكاليف المشتركة وتسوية الحسابات. توضح هذه السياسة المعلومات التي نجمعها وكيف نستخدمها والخيارات المتاحة لك."
      ],
      "sections": [
        {
          "heading": "المعلومات التي نجمعها",
          "paragraphs": [],
          "items": [
            "معلومات الحساب: بريدك الإلكتروني واسم المستخدم واسم العرض والصورة الشخصية.",
            "المحتوى الذي تنشئه: المجموعات وأعضاؤها والمصروفات وطريقة تقسيمها والتسويات والصداقات وسجل النشاط.",
            "التفضيلات: اللغة وإعدادات العرض."
          ]
        },
        {
          "heading": "كيف نستخدم معلوماتك",
          "paragraphs": [],
          "items": [
            "لتقديم الخدمة: تسجيل دخولك وعرض مجموعاتك وحساب الأرصدة ومساعدتك على تسوية الحسابات.",
            "للحفاظ على أمان الخدمة وعملها بشكل سليم.",
            "**لا نبيع معلوماتك الشخصية** ولا نستخدمها في الإعلانات."
          ]
        },
        {
          "heading": "المشاركة",
          "paragraphs": [],
          "items": [
            "ملفك الشخصي خاص افتراضيًا. لا يمكن للآخرين العثور عليك إلا باسم المستخدم الدقيق، أو إذا اخترت جعل ملفك عامًا.",
            "يمكن لأعضاء أي مجموعة تنتمي إليها رؤية اسم العرض والصورة الشخصية والمصروفات والأرصدة المشتركة داخل تلك المجموعة.",
            "لا نشارك المعلومات إلا بالقدر اللازم لتشغيل الخدمة، أو عندما يقتضي القانون ذلك."
          ]
        },
        {
          "heading": "أمان البيانات",
          "paragraphs": [],
          "items": [
            "نستخدم تدابير أمان معتمدة في هذا المجال، تشمل التشفير أثناء النقل وضوابط وصول صارمة، بحيث لا يصل إلى البيانات إلا المستخدمون المخوّلون برؤيتها."
          ]
        },
        {
          "heading": "خياراتك",
          "paragraphs": [],
          "items": [
            "يمكنك تحديث ملفك الشخصي في أي وقت.",
            "يمكنك مغادرة أي مجموعة بعد تسوية رصيدك فيها.",
            "يمكنك طلب حذف حسابك. عند حذف الحساب تُزال المعلومات الشخصية؛ وقد يُحتفظ بالسجلات المشتركة مع المجموعة بشكل مجهول الهوية حتى تبقى أرصدة باقي الأعضاء صحيحة."
          ]
        },
        {
          "heading": "تعديلات هذه السياسة",
          "paragraphs": [],
          "items": [
            "قد نحدّث هذه السياسة من وقت لآخر، وسنعلن عن أي تغييرات جوهرية داخل التطبيق."
          ]
        },
        {
          "heading": "التواصل",
          "paragraphs": [],
          "items": [
            "لأي استفسار عن الخصوصية، تواصل معنا عبر التطبيق."
          ]
        }
      ]
    }
  },
  "terms": {
    "en": {
      "title": "Terms of Use",
      "intro": [],
      "sections": [
        {
          "heading": "",
          "paragraphs": [],
          "items": [
            "FairShare helps groups record and split shared expenses. Balances shown in the app reflect information entered by members. FairShare does not transfer money and is not a bank or payment service; any payments between members happen outside the app.",
            "You are responsible for the accuracy of the information you add and for keeping your account credentials secure.",
            "You agree not to misuse the service, including attempting to access other users' data, sending spam, or interfering with the platform.",
            "The service is provided \"as is\" without warranties of any kind. We may update features and these terms, and will announce material changes in the app.",
            "We may suspend or terminate accounts that violate these terms."
          ]
        }
      ]
    },
    "ar": {
      "title": "شروط الاستخدام",
      "intro": [],
      "sections": [
        {
          "heading": "",
          "paragraphs": [],
          "items": [
            "يساعد FairShare المجموعات على تسجيل المصروفات المشتركة وتقسيمها. الأرصدة المعروضة في التطبيق تعكس المعلومات التي أدخلها الأعضاء. FairShare لا يحوّل الأموال وليس بنكًا أو خدمة دفع؛ أي مدفوعات بين الأعضاء تتم خارج التطبيق.",
            "أنت مسؤول عن دقة المعلومات التي تضيفها وعن حماية بيانات دخول حسابك.",
            "توافق على عدم إساءة استخدام الخدمة، بما في ذلك محاولة الوصول إلى بيانات مستخدمين آخرين أو إرسال رسائل مزعجة أو التدخل في عمل المنصة.",
            "تُقدَّم الخدمة «كما هي» دون أي ضمانات. قد نحدّث الميزات وهذه الشروط، وسنعلن عن التغييرات الجوهرية داخل التطبيق.",
            "قد نوقف أو ننهي الحسابات التي تخالف هذه الشروط."
          ]
        }
      ]
    }
  }
};
