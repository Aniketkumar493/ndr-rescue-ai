const VALID_SLOTS = ["morning", "afternoon", "evening"];

/**
 * Return current Date shifted to IST (UTC+5:30).
 */
export function getNowIst() {
  const now = new Date();
  const istOffsetMs = 5.5 * 60 * 60 * 1000;
  return new Date(now.getTime() + istOffsetMs);
}

/**
 * Compute YYYY-MM-DD in IST for a dayOffset (0 = today, 1 = tomorrow, ..., 3 = +3 days).
 * Enforces rule: today to 3 days ahead, no Sundays.
 */
export function resolveReattemptDate(dayOffset = 1) {
  const clamped = Math.max(0, Math.min(3, Number(dayOffset) || 1));
  const istNow = getNowIst();
  const target = new Date(istNow);
  target.setUTCDate(target.getUTCDate() + clamped);

  let shiftedFromSunday = false;
  // getUTCDay() === 0 means Sunday on our IST-shifted Date
  if (target.getUTCDay() === 0) {
    shiftedFromSunday = true;
    // Move to Monday if within 3-day window, else Saturday
    if (clamped < 3) {
      target.setUTCDate(target.getUTCDate() + 1);
    } else {
      target.setUTCDate(target.getUTCDate() - 1);
    }
  }

  const yyyy = target.getUTCFullYear();
  const mm = String(target.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(target.getUTCDate()).padStart(2, "0");

  return {
    date: `${yyyy}-${mm}-${dd}`,
    shiftedFromSunday,
  };
}

export function isValidSlot(slot) {
  return VALID_SLOTS.includes(String(slot || "").toLowerCase());
}

/**
 * Detect explicit customer opt-out / STOP commands across languages.
 */
export function isStopCommand(text) {
  const clean = String(text || "").trim().toLowerCase();
  if (!clean) return false;
  return (
    clean === "stop" ||
    clean === "unsubscribe" ||
    clean === "stop messaging" ||
    clean === "stop messages" ||
    clean === "रोको" ||
    clean === "बंद करो" ||
    clean === "நிறுத்து"
  );
}

/**
 * Generate the reason-specific opening message in English, Hindi, Hinglish, or Tamil.
 */
export function getOpeningMessage({ reasonCode, language = "en", shipment }) {
  const lang = ["en", "hi", "hinglish", "ta"].includes(language) ? language : "en";
  const firstName = String(shipment?.customerName || "Customer").split(" ")[0];
  const brand = shipment?.brand || "your order";
  const awb = shipment?.awb || "";

  const templates = {
    ADDRESS_ISSUE: {
      en: `Hi ${firstName}, delivery for your ${brand} order (${awb}) failed due to an address issue. Please share your complete house/flat number, landmark, and pincode so we can re-attempt delivery.`,
      hi: `नमस्ते ${firstName}, आपके ${brand} ऑर्डर (${awb}) की डिलीवरी पते की समस्या के कारण नहीं हो सकी। कृपया अपना पूरा मकान/फ्लैट नंबर, लैंडमार्क और पिनकोड साझा करें।`,
      hinglish: `Hi ${firstName}, aapke ${brand} order (${awb}) ki delivery address issue ki wajah se nahi ho payi. Please apna complete house/flat number, landmark aur pincode share karein.`,
      ta: `வணக்கம் ${firstName}, உங்கள் ${brand} ஆர்டர் (${awb}) முகவரி சிக்கலால் டெலிவரி செய்ய முடியவில்லை. தயவுசெய்து முழு வீடு/பிளாட் எண், அடையாளம் மற்றும் பின்கோடை பகிரவும்.`,
    },
    COD_NOT_READY: {
      en: `Hi ${firstName}, delivery for your ${brand} COD order (${awb}) failed as cash was not ready. Would you like to switch to online prepaid payment or schedule a new delivery slot (morning/afternoon/evening)?`,
      hi: `नमस्ते ${firstName}, आपके ${brand} COD ऑर्डर (${awb}) की डिलीवरी नकद तैयार न होने से नहीं हो सकी। क्या आप ऑनलाइन प्रीपेड भुगतान करना चाहेंगे या नया डिलीवरी स्लॉट चुनेंगे?`,
      hinglish: `Hi ${firstName}, aapke ${brand} COD order (${awb}) ki delivery cash ready na hone se nahi ho payi. Kya aap online prepaid payment par switch karna chahenge ya naya delivery slot (morning/afternoon/evening) book karein?`,
      ta: `வணக்கம் ${firstName}, உங்கள் ${brand} COD ஆர்டர் (${awb}) பணம் தயாராக இல்லாததால் டெலிவரி ஆகவில்லை. ஆன்லைன் ப்ரீபெய்ட் முறைக்கு மாற விரும்புகிறீர்களா அல்லது புதிய நேரத்தைத் தேர்ந்தெடுக்கிறீர்களா?`,
    },
    CUSTOMER_REFUSED: {
      en: `Hi ${firstName}, our courier noted that your ${brand} order (${awb}) was refused at delivery. Would you like to reschedule a re-attempt, or should we cancel and return it?`,
      hi: `नमस्ते ${firstName}, आपके ${brand} ऑर्डर (${awb}) की डिलीवरी मना कर दी गई थी। क्या आप इसे दोबारा डिलीवर करवाना चाहेंगे या कैंसल (RTO) कर दें?`,
      hinglish: `Hi ${firstName}, aapke ${brand} order (${awb}) ki delivery refuse hui thi. Kya aap re-attempt reschedule karna chahenge ya cancel (RTO) kar dein?`,
      ta: `வணக்கம் ${firstName}, உங்கள் ${brand} ஆர்டர் (${awb}) டெலிவரி மறுக்கப்பட்டதாகப் பதிவாகியுள்ளது. மீண்டும் டெலிவரி செய்ய வேண்டுமா அல்லது ரத்து (RTO) செய்யலாமா?`,
    },
    FUTURE_DELIVERY_REQUESTED: {
      en: `Hi ${firstName}, you requested a later delivery for your ${brand} order (${awb}). Which day (today to next 3 days, except Sunday) and slot (morning, afternoon, evening) works best?`,
      hi: `नमस्ते ${firstName}, आपने अपने ${brand} ऑर्डर (${awb}) की डिलीवरी बाद में करने को कहा था। कृपया अगले 3 दिनों (रविवार छोड़कर) में कोई दिन और स्लॉट (सुबह/दोपहर/शाम) बताएं।`,
      hinglish: `Hi ${firstName}, aapne ${brand} order (${awb}) ke liye later delivery request ki thi. Agle 3 din (Sunday chhodkar) mein kaunsa din aur slot (morning/afternoon/evening) suitable rahega?`,
      ta: `வணக்கம் ${firstName}, உங்கள் ${brand} ஆர்டர் (${awb}) பிறிதொரு நாளில் டெலிவரி செய்யக் கேட்டிருந்தீர்கள். அடுத்த 3 நாட்களில் (ஞாயிறு தவிர) எந்த நாள் மற்றும் நேரம் (காலை/மதியம்/மாலை) வசதியாக இருக்கும்?`,
    },
    CUSTOMER_NOT_REACHABLE: {
      en: `Hi ${firstName}, we tried delivering your ${brand} order (${awb}) but couldn't reach you. Please share a preferred day (today to next 3 days, except Sunday) and slot (morning/afternoon/evening) for re-attempt.`,
      hi: `नमस्ते ${firstName}, आपके ${brand} ऑर्डर (${awb}) की डिलीवरी के समय संपर्क नहीं हो सका। कृपया अगले 3 दिनों (रविवार छोड़कर) में नया दिन और स्लॉट (सुबह/दोपहर/शाम) बताएं।`,
      hinglish: `Hi ${firstName}, aapke ${brand} order (${awb}) ki delivery ke time aap reachable nahi the. Please agle 3 din (Sunday chhodkar) mein re-attempt ke liye din aur slot (morning/afternoon/evening) batayein.`,
      ta: `வணக்கம் ${firstName}, உங்கள் ${brand} ஆர்டர் (${awb}) டெலிவரிக்காகத் தொடர்பு கொள்ள முடியவில்லை. அடுத்த 3 நாட்களில் (ஞாயிறு தவிர) மீண்டும் டெலிவரி செய்ய நாள் மற்றும் நேரத்தைத் தெரிவிக்கவும்.`,
    },
  };

  const group = templates[reasonCode] || templates.CUSTOMER_NOT_REACHABLE;
  return group[lang];
}

/**
 * Single reminder message when customer has not replied yet.
 */
export function getReminderMessage(language = "en", awb = "") {
  const map = {
    en: `Gentle reminder regarding your order (${awb}): please reply with your preferred delivery slot or let us know if you'd like to cancel. Reply STOP to opt out.`,
    hi: `आपके ऑर्डर (${awb}) के लिए एक रिमाइंडर: कृपया अपना पसंदीदा डिलीवरी स्लॉट बताएं या कैंसल करने के लिए लिखें। संदेश बंद करने के लिए STOP लिखें।`,
    hinglish: `Aapke order (${awb}) ke liye ek reminder: please apna preferred delivery slot batayein ya cancel karne ke liye reply karein. Opt out ke liye STOP likhein.`,
    ta: `உங்கள் ஆர்டர் (${awb}) பற்றிய நினைவூட்டல்: தயவுசெய்து உங்கள் விருப்பமான டெலிவரி நேரத்தைப் பகிரவும் அல்லது ரத்து செய்யத் தெரிவிக்கவும். நிறுத்த STOP என அனுப்பவும்.`,
  };
  return map[language] || map.en;
}
