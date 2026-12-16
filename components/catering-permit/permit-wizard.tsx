"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import {
  DEFAULT_PERMIT_DATA,
  PERMIT_LANGUAGES,
  extractPermitUpdatesFromMessages,
  permitLanguageSchema,
  sanitizePermitMessages,
  type CateringPermitData,
  type PermitChatMessage,
  type PermitLanguageCode,
  type PermitSession,
} from "@/lib/catering-permit";
import {
  notifyPermitSession,
  savePermitProgress,
  startPermitSession,
  type ResumablePermitSession,
} from "@/app/actions/permit";
import { cn } from "@/lib/utils";
import {
  Mic,
  MicOff,
  Send,
  Download,
  Loader2,
  AlertCircle,
  RefreshCw,
  Trash2,
  ChevronDown,
  Save,
  Copy,
  Check,
  Info,
} from "lucide-react";

// ─── constants ──────────────────────────────────────────────────────────────
const LEGACY_FORM_DATA_KEY = "permit-wizard-form-v1";
const SESSION_DATA_KEY = "permit-wizard-session-v1";
const MESSAGES_DATA_KEY = "permit-wizard-messages-v1";
const LANGUAGE_KEY = "permit-wizard-language-v1";
const DOWNLOAD_NOTIFIED_KEY = "permit-wizard-download-notified-v1";
const STREAM_TIMEOUT_MS = 60_000;

const UI_TRANSLATIONS = {
  en: {
    saveBtn: "Save progress & get link",
    saving: "Saving…",
    starting: "Starting…",
    autoSaveNote: "Your chat saves automatically on this device after every message.",
    savedTitle: "Progress saved",
    savedBody: "Open this link on any device to continue where you left off:",
    savedEmailed: "We also emailed this link to {email}.",
    emailNotSent: "We couldn't send the email, so copy the link above and keep it somewhere safe.",
    copyLink: "Copy link",
    copied: "Copied!",
    startOverTitle: "Start over?",
    startOverBody: "This deletes your chat and answers from this device. If you saved a link, it will still open your saved copy.",
    startOverConfirm: "Yes, start over",
    cancel: "Cancel",
    resumeNotFound: "We couldn't find that saved application. Check the link in your email, or start a new one below.",
    resumedNotice: "Welcome back! Your saved application has been restored.",
    localOnly: "We couldn't reach our server, so your progress is saved on this device only. Use “Save progress” later to get a link.",
    unsupportedText: "Some text couldn't be printed on the PDF because it uses characters the form can't display. Ask the assistant to rewrite it in English:",
    tryAgain: "Try again",
    title: "Santa Clara County Catering Permit Assistant",
    subtitle: "We'll fill out your application step by step. Speak or type in your language.",
    pricingTrial: "The service fee will be $100, but is currently in free trial.",
    startOver: "Start over",
    languageLabel: "Language:",
    welcomeGreeting: "👋 Welcome to the Culinary Block Permit Assistant!",
    welcomeIntro: "I'll help you with the Santa Clara County DEH catering permit application.",
    welcomeQuestion: "Before we begin: What do you want to focus on today? We can start with the basics (business name, address), or jump straight to the tricky parts (menu items, safety procedures, transport). Which would you prefer?",
    typeOrSpeak: "Type below, or tap the mic to speak",
    appSoFar: "Your application so far",
    fieldDba: "Catering name (DBA)",
    fieldOwner: "Owner",
    fieldPhoneEmail: "Phone / Email",
    fieldMenu: "Menu items",
    fieldHost: "Host facility",
    downloadBtn: "Download filled PDF",
    stillNeeded: "Still needed:",
    footerNote: "Complete the chat to collect all required fields, then download. Submit the PDF and $446 fee to the county.",
    placeholder: "Type or speak your answer...",
    missingDba: "business name",
    missingOwner: "owner name",
    missingPhone: "phone number",
    missingEmail: "email address",
    missingMenu: "at least one menu item",
    intakeTitle: "Let's get started",
    intakeSubtitle: "Please provide your basic information so we can set up your permit application file.",
    intakeBusinessName: "Business Name (DBA)",
    intakeOwnerName: "Owner Full Name",
    intakeEmail: "Email Address",
    intakePhone: "Phone Number",
    intakeConsent: "I understand that my permit application chat data may be saved and used to improve the performance of the AI permit assistant.",
    intakeStartChat: "Start Chat"
  },
  es: {
    saveBtn: "Guardar progreso y obtener enlace",
    saving: "Guardando…",
    starting: "Iniciando…",
    autoSaveNote: "Su chat se guarda automáticamente en este dispositivo después de cada mensaje.",
    savedTitle: "Progreso guardado",
    savedBody: "Abra este enlace en cualquier dispositivo para continuar donde lo dejó:",
    savedEmailed: "También enviamos este enlace a {email}.",
    emailNotSent: "No pudimos enviar el correo; copie el enlace de arriba y guárdelo en un lugar seguro.",
    copyLink: "Copiar enlace",
    copied: "¡Copiado!",
    startOverTitle: "¿Empezar de nuevo?",
    startOverBody: "Esto borra su chat y sus respuestas de este dispositivo. Si guardó un enlace, este seguirá abriendo su copia guardada.",
    startOverConfirm: "Sí, empezar de nuevo",
    cancel: "Cancelar",
    resumeNotFound: "No encontramos esa solicitud guardada. Revise el enlace en su correo o empiece una nueva abajo.",
    resumedNotice: "¡Bienvenido de nuevo! Restauramos su solicitud guardada.",
    localOnly: "No pudimos conectar con nuestro servidor, así que su progreso se guarda solo en este dispositivo. Use “Guardar progreso” más tarde para obtener un enlace.",
    unsupportedText: "Parte del texto no se pudo imprimir en el PDF porque usa caracteres que el formulario no admite. Pida al asistente que lo escriba en inglés:",
    tryAgain: "Intentar de nuevo",
    title: "Asistente de Permisos de Catering del Condado de Santa Clara",
    subtitle: "Completaremos su solicitud paso a paso. Hable o escriba en su idioma.",
    pricingTrial: "La tarifa de servicio será de $100, pero actualmente está en prueba gratuita.",
    startOver: "Empezar de nuevo",
    languageLabel: "Idioma:",
    welcomeGreeting: "👋 ¡Bienvenido al Asistente de Permisos de Culinary Block!",
    welcomeIntro: "Le ayudaré con la solicitud del permiso de catering del DEH del Condado de Santa Clara.",
    welcomeQuestion: "Antes de comenzar: ¿En qué desea enfocarse hoy? Podemos empezar con lo básico (nombre del negocio, dirección), o pasar directamente a las partes difíciles (elementos del menú, procedimientos de seguridad, transporte). ¿Qué prefiere?",
    typeOrSpeak: "Escriba abajo, o toque el micrófono para hablar",
    appSoFar: "Su solicitud hasta ahora",
    fieldDba: "Nombre del catering (DBA)",
    fieldOwner: "Propietario",
    fieldPhoneEmail: "Teléfono / Correo electrónico",
    fieldMenu: "Elementos del menú",
    fieldHost: "Instalación anfitriona",
    downloadBtn: "Descargar PDF rellenado",
    stillNeeded: "Aún se necesita:",
    footerNote: "Complete el chat para recopilar todos los campos necesarios y luego descárguelo. Envie el PDF y la tarifa de $446 al condado.",
    placeholder: "Escriba o hable su respuesta...",
    missingDba: "nombre del negocio",
    missingOwner: "nombre del propietario",
    missingPhone: "número de teléfono",
    missingEmail: "correo electrónico",
    missingMenu: "al menos un elemento del menú",
    intakeTitle: "Empecemos",
    intakeSubtitle: "Por favor, proporcione su información básica para que podamos configurar su archivo de solicitud de permiso.",
    intakeBusinessName: "Nombre del Negocio (DBA)",
    intakeOwnerName: "Nombre Completo del Propietario",
    intakeEmail: "Correo Electrónico",
    intakePhone: "Número de Teléfono",
    intakeConsent: "Entiendo que los datos de mi chat de solicitud de permiso pueden ser guardados y utilizados para mejorar el rendimiento del asistente de permisos de IA.",
    intakeStartChat: "Iniciar Chat"
  },
  zh: {
    saveBtn: "保存进度并获取链接",
    saving: "正在保存…",
    starting: "正在开始…",
    autoSaveNote: "每条消息后，您的聊天都会自动保存在此设备上。",
    savedTitle: "进度已保存",
    savedBody: "在任何设备上打开此链接即可从上次中断的地方继续：",
    savedEmailed: "我们也已将此链接发送至 {email}。",
    emailNotSent: "我们无法发送邮件，请复制上面的链接并妥善保存。",
    copyLink: "复制链接",
    copied: "已复制！",
    startOverTitle: "重新开始？",
    startOverBody: "这将从此设备上删除您的聊天记录和答案。如果您保存了链接，该链接仍会打开您保存的副本。",
    startOverConfirm: "是的，重新开始",
    cancel: "取消",
    resumeNotFound: "找不到该已保存的申请。请检查邮件中的链接，或在下方开始新的申请。",
    resumedNotice: "欢迎回来！您保存的申请已恢复。",
    localOnly: "无法连接到我们的服务器，因此您的进度仅保存在此设备上。稍后请使用“保存进度”获取链接。",
    unsupportedText: "部分文字无法打印到 PDF 上，因为表格不支持这些字符。请让助手用英文重写：",
    tryAgain: "重试",
    title: "圣克拉拉县餐饮许可证助手",
    subtitle: "我们将逐步填写您的申请。请使用您的语言说话或打字。",
    pricingTrial: "服务费为 100 美元，但目前处于免费试用期。",
    startOver: "重新开始",
    languageLabel: "语言:",
    welcomeGreeting: "👋 欢迎使用 Culinary Block 许可证助手！",
    welcomeIntro: "我将帮助您完成圣克拉拉县 DEH 餐饮许可证申请。",
    welcomeQuestion: "在开始之前：您今天想重点关注什么？我们可以从基本信息（公司名称、地址）开始，或者直接进入复杂部分（菜单项、安全程序、运输）。您更喜欢哪一个？",
    typeOrSpeak: "在下方输入，或点击麦克风说话",
    appSoFar: "您目前的申请",
    fieldDba: "餐饮名称 (DBA)",
    fieldOwner: "所有者",
    fieldPhoneEmail: "电话 / 电子邮件",
    fieldMenu: "菜单项目",
    fieldHost: "东道主设施",
    downloadBtn: "下载填好的 PDF",
    stillNeeded: "仍然需要:",
    footerNote: "完成聊天以收集所有必填字段，然后下载。将 PDF 和 446 美元的费用提交给县政府。",
    placeholder: "输入或说出您的答案...",
    missingDba: "公司名称",
    missingOwner: "所有者姓名",
    missingPhone: "电话号码",
    missingEmail: "电子邮件地址",
    missingMenu: "至少有一个菜单项目",
    intakeTitle: "我们开始吧",
    intakeSubtitle: "请提供您的基本信息，以便我们设置您的许可证申请文件。",
    intakeBusinessName: "公司名称 (DBA)",
    intakeOwnerName: "所有者全名",
    intakeEmail: "电子邮件地址",
    intakePhone: "电话号码",
    intakeConsent: "我了解我的许可证申请聊天数据可能会被保存并用于改善 AI 许可证助手的性能。",
    intakeStartChat: "开始聊天"
  },
  vi: {
    saveBtn: "Lưu tiến độ và nhận liên kết",
    saving: "Đang lưu…",
    starting: "Đang bắt đầu…",
    autoSaveNote: "Cuộc trò chuyện của bạn được tự động lưu trên thiết bị này sau mỗi tin nhắn.",
    savedTitle: "Đã lưu tiến độ",
    savedBody: "Mở liên kết này trên bất kỳ thiết bị nào để tiếp tục từ chỗ bạn đã dừng:",
    savedEmailed: "Chúng tôi cũng đã gửi liên kết này tới {email}.",
    emailNotSent: "Chúng tôi không gửi được email, hãy sao chép liên kết ở trên và lưu lại cẩn thận.",
    copyLink: "Sao chép liên kết",
    copied: "Đã sao chép!",
    startOverTitle: "Bắt đầu lại?",
    startOverBody: "Thao tác này sẽ xóa cuộc trò chuyện và câu trả lời của bạn khỏi thiết bị này. Nếu bạn đã lưu liên kết, liên kết đó vẫn mở bản đã lưu của bạn.",
    startOverConfirm: "Có, bắt đầu lại",
    cancel: "Hủy",
    resumeNotFound: "Chúng tôi không tìm thấy đơn đã lưu đó. Hãy kiểm tra liên kết trong email, hoặc bắt đầu đơn mới bên dưới.",
    resumedNotice: "Chào mừng bạn trở lại! Đơn đã lưu của bạn đã được khôi phục.",
    localOnly: "Không thể kết nối với máy chủ, nên tiến độ của bạn chỉ được lưu trên thiết bị này. Hãy dùng “Lưu tiến độ” sau để nhận liên kết.",
    unsupportedText: "Một số chữ không in được lên PDF vì biểu mẫu không hỗ trợ các ký tự đó. Hãy yêu cầu trợ lý viết lại bằng tiếng Anh:",
    tryAgain: "Thử lại",
    title: "Trợ lý Giấy phép Dịch vụ Ăn uống Quận Santa Clara",
    subtitle: "Chúng tôi sẽ điền đơn đăng ký của bạn từng bước một. Nói hoặc nhập bằng ngôn ngữ của bạn.",
    pricingTrial: "Phí dịch vụ sẽ là $100 nhưng hiện đang được dùng thử miễn phí.",
    startOver: "Bắt đầu lại",
    languageLabel: "Ngôn ngữ:",
    welcomeGreeting: "👋 Chào mừng đến với Trợ lý Giấy phép Culinary Block!",
    welcomeIntro: "Tôi sẽ giúp bạn với đơn xin giấy phép dịch vụ ăn uống của DEH Quận Santa Clara.",
    welcomeQuestion: "Trước khi chúng ta bắt đầu: Hôm nay bạn muốn tập trung vào điều gì? Chúng ta có thể bắt đầu với những thông tin cơ bản (tên doanh nghiệp, địa chỉ), hoặc đi thẳng vào những phần phức tạp (thực đơn, quy trình an toàn, vận chuyển). Bạn thích điều nào hơn?",
    typeOrSpeak: "Nhập vào bên dưới, hoặc nhấn vào micrô để nói",
    appSoFar: "Đơn đăng ký của bạn cho đến nay",
    fieldDba: "Tên dịch vụ ăn uống (DBA)",
    fieldOwner: "Chủ sở hữu",
    fieldPhoneEmail: "Điện thoại / Email",
    fieldMenu: "Thực đơn",
    fieldHost: "Cơ sở lưu trữ",
    downloadBtn: "Tải xuống PDF đã điền",
    stillNeeded: "Vẫn cần:",
    footerNote: "Hoàn thành cuộc trò chuyện để thu thập tất cả các trường bắt buộc, sau đó tải xuống. Nộp bản PDF và khoản phí $446 cho quận.",
    placeholder: "Nhập hoặc nói câu trả lời của bạn...",
    missingDba: "tên doanh nghiệp",
    missingOwner: "tên chủ sở hữu",
    missingPhone: "số điện thoại",
    missingEmail: "địa chỉ email",
    missingMenu: "ít nhất một mục thực đơn",
    intakeTitle: "Hãy bắt đầu",
    intakeSubtitle: "Vui lòng cung cấp thông tin cơ bản của bạn để chúng tôi có thể thiết lập hồ sơ xin giấy phép của bạn.",
    intakeBusinessName: "Tên Doanh nghiệp (DBA)",
    intakeOwnerName: "Họ và Tên Chủ sở hữu",
    intakeEmail: "Địa chỉ Email",
    intakePhone: "Số điện thoại",
    intakeConsent: "Tôi hiểu rằng dữ liệu trò chuyện xin giấy phép của tôi có thể được lưu lại và sử dụng để cải thiện hiệu suất của trợ lý giấy phép AI.",
    intakeStartChat: "Bắt đầu Trò chuyện"
  }
};
type Translations = (typeof UI_TRANSLATIONS)["en"];

// ─── local (this-device) persistence ────────────────────────────────────────
// Everything is read in effects only, never during render (hydration safety).
function readJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage full or unavailable (private mode) — the server copy still works.
  }
}

function clearLocalPermitState() {
  try {
    for (const key of [LEGACY_FORM_DATA_KEY, SESSION_DATA_KEY, MESSAGES_DATA_KEY, LANGUAGE_KEY, DOWNLOAD_NOTIFIED_KEY]) {
      localStorage.removeItem(key);
    }
  } catch {
    // ignore
  }
}

function isValidSession(value: unknown): value is PermitSession {
  const s = value as PermitSession | null;
  return Boolean(s && typeof s.sessionId === "string" && s.sessionId && typeof s.businessName === "string");
}

// ── Simple inline markdown renderer (bold, italic, line breaks) ──────────────
function renderMarkdown(text: string): React.ReactNode[] {
  return text.split("\n").flatMap((line, li, lines) => {
    const parts: React.ReactNode[] = [];
    const regex = /(\*\*(.+?)\*\*|\*(.+?)\*)/g;
    let lastIndex = 0;
    let match;
    while ((match = regex.exec(line)) !== null) {
      if (match.index > lastIndex) {
        parts.push(line.slice(lastIndex, match.index));
      }
      if (match[2]) {
        parts.push(<strong key={`${li}-b-${match.index}`}>{match[2]}</strong>);
      } else if (match[3]) {
        parts.push(<em key={`${li}-i-${match.index}`}>{match[3]}</em>);
      }
      lastIndex = match.index + match[0].length;
    }
    if (lastIndex < line.length) {
      parts.push(line.slice(lastIndex));
    }
    if (li < lines.length - 1) {
      parts.push(<br key={`br-${li}`} />);
    }
    return parts;
  });
}

// ── Voice input language mapping ─────────────────────────────────────────────
const langMap: Record<PermitLanguageCode, string> = {
  en: "en-US",
  es: "es-US",
  zh: "zh-CN",
  vi: "vi-VN",
};

type SaveState =
  | { status: "idle" }
  | { status: "saving" }
  | { status: "saved"; url: string; emailed: boolean }
  | { status: "error"; message: string };

// ─── component ──────────────────────────────────────────────────────────────
export function PermitWizard({
  initialResume = null,
  resumeNotFound = false,
}: {
  /** Saved application loaded on the server from a ?resume=<id> link. */
  initialResume?: ResumablePermitSession | null;
  resumeNotFound?: boolean;
}) {
  const [language, setLanguage] = useState<PermitLanguageCode>(initialResume?.language ?? "en");
  const [permitData, setPermitData] = useState<CateringPermitData>(DEFAULT_PERMIT_DATA);
  const [isListening, setIsListening] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [speechSupported, setSpeechSupported] = useState(false);
  // True once saved state has been restored — nothing is written before that,
  // so an empty first render can never overwrite a saved conversation.
  const [restored, setRestored] = useState(false);

  // Session / Intake State
  const [session, setSession] = useState<PermitSession | null>(null);
  const [intakeForm, setIntakeForm] = useState<Omit<PermitSession, "sessionId">>({
    businessName: "",
    ownerName: "",
    email: "",
    phone: "",
    consent: false,
  });
  const [isStarting, setIsStarting] = useState(false);

  // Error / feedback states
  const [chatError, setChatError] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [unprintable, setUnprintable] = useState<string[]>([]);
  const [micError, setMicError] = useState<string | null>(null);
  const [notice, setNotice] = useState<"resumed" | "notFound" | "localOnly" | null>(
    resumeNotFound ? "notFound" : null
  );
  const [saveState, setSaveState] = useState<SaveState>({ status: "idle" });
  const [linkCopied, setLinkCopied] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const streamTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const languageRef = useRef(language);
  languageRef.current = language;

  const sessionRef = useRef(session);
  sessionRef.current = session;

  const transport = useMemo(
    () =>
      new DefaultChatTransport({
        api: "/api/catering-permit/chat",
        body: () => ({
          language: languageRef.current,
          sessionId: sessionRef.current?.sessionId,
          sessionData: sessionRef.current,
        }),
      }),
    []
  );

  const {
    messages,
    setMessages,
    sendMessage,
    regenerate,
    status,
    error: chatApiError,
    stop,
  } = useChat<PermitChatMessage>({ transport });

  const isLoading = status === "streaming" || status === "submitted";
  const t: Translations = UI_TRANSLATIONS[language] || UI_TRANSLATIONS.en;

  // ── Restore on first mount: resume link (server copy) or this device ──────
  useEffect(() => {
    const localSession = readJson<PermitSession>(SESSION_DATA_KEY);
    const localMessages = readJson<PermitChatMessage[]>(MESSAGES_DATA_KEY) ?? [];
    const localLanguage = permitLanguageSchema.safeParse(readJson<string>(LANGUAGE_KEY));

    let chosenSession: PermitSession | null = isValidSession(localSession) ? localSession : null;
    let chosenMessages: PermitChatMessage[] = Array.isArray(localMessages) ? localMessages : [];
    let chosenLanguage: PermitLanguageCode | null = localLanguage.success ? localLanguage.data : null;

    if (initialResume) {
      // The device may hold a newer copy of the same application (e.g. the
      // last answer was saved locally but the server save failed) — keep it.
      const sameSession = chosenSession?.sessionId === initialResume.session.sessionId;
      const localIsNewer = sameSession && chosenMessages.length > initialResume.messages.length;
      if (!localIsNewer) {
        chosenSession = initialResume.session;
        chosenMessages = initialResume.messages;
      }
      chosenLanguage = initialResume.language;
      setNotice("resumed");
      // Drop ?resume= from the address bar; this device now holds the copy.
      window.history.replaceState(null, "", window.location.pathname);
    }

    if (chosenSession) setSession(chosenSession);
    if (chosenLanguage) setLanguage(chosenLanguage);
    const clean = sanitizePermitMessages(chosenMessages);
    if (clean.length > 0) setMessages(clean);
    setRestored(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // intentionally runs only once on mount

  // ── Derive permit data from AI tool calls (+ intake answers as fallback) ──
  useEffect(() => {
    const next = { ...extractPermitUpdatesFromMessages(messages) };
    if (session) {
      if (!next.catering_dba) next.catering_dba = session.businessName;
      if (!next.owner_name) next.owner_name = session.ownerName;
      if (!next.owner_email) next.owner_email = session.email;
      if (!next.owner_phone) next.owner_phone = session.phone;
    }
    setPermitData(next);
  }, [messages, session]);

  // ── Persist to this device (only between answers, never mid-stream) ──────
  useEffect(() => {
    if (!restored || isLoading || messages.length === 0) return;
    writeJson(MESSAGES_DATA_KEY, sanitizePermitMessages(messages));
  }, [messages, isLoading, restored]);

  useEffect(() => {
    if (restored && session) writeJson(SESSION_DATA_KEY, session);
  }, [session, restored]);

  useEffect(() => {
    if (restored) writeJson(LANGUAGE_KEY, language);
  }, [language, restored]);

  // A new message makes any previously shown save link out of date.
  useEffect(() => {
    if (isLoading) setSaveState((s) => (s.status === "saved" ? { status: "idle" } : s));
  }, [isLoading]);

  // ── Auto-scroll chat to bottom ────────────────────────────────────────────
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  // ── Detect browser speech support ─────────────────────────────────────────
  useEffect(() => {
    setSpeechSupported(
      "webkitSpeechRecognition" in window || "SpeechRecognition" in window
    );
  }, []);

  // ── Surface API errors from useChat ───────────────────────────────────────
  useEffect(() => {
    if (chatApiError) {
      const raw = chatApiError.message || "Something went wrong. Please try again.";
      const isQuota =
        raw.includes("quota") ||
        raw.includes("rate limit") ||
        raw.includes("RESOURCE_EXHAUSTED");
      setChatError(
        isQuota
          ? "The AI service has reached its rate limit. Please wait a minute and try again, or check your Google AI plan."
          : raw
      );
    }
  }, [chatApiError]);

  // ── Clear chat error when a new stream starts ─────────────────────────────
  useEffect(() => {
    if (status === "streaming") setChatError(null);
  }, [status]);

  // ── Streaming timeout: abort + show error if AI takes > 60 s ─────────────
  useEffect(() => {
    if (isLoading) {
      streamTimeoutRef.current = setTimeout(() => {
        stop();
        setChatError(
          "The AI is taking too long to respond. Please try sending your message again."
        );
      }, STREAM_TIMEOUT_MS);
    } else {
      if (streamTimeoutRef.current) {
        clearTimeout(streamTimeoutRef.current);
        streamTimeoutRef.current = null;
      }
    }
    return () => {
      if (streamTimeoutRef.current) clearTimeout(streamTimeoutRef.current);
    };
  }, [isLoading, stop]);

  // ── Input states ───────────────────────────────────────────────────────────
  const [inputValue, setInputValue] = useState("");

  const handleIntakeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!intakeForm.businessName || !intakeForm.ownerName || !intakeForm.email || !intakeForm.phone || !intakeForm.consent) return;
    setIsStarting(true);

    // Create the saved application on the server right away so a resume link
    // works from the start. If that fails, carry on with this device only.
    let sessionId: string = crypto.randomUUID();
    let savedToCloud = false;
    try {
      const res = await startPermitSession({ ...intakeForm, consent: true }, language);
      sessionId = res.sessionId;
      savedToCloud = res.savedToCloud;
    } catch {
      savedToCloud = false;
    }

    setSession({ sessionId, ...intakeForm });
    if (!savedToCloud) setNotice("localOnly");
    setIsStarting(false);
  };

  const handleSubmit = useCallback(
    (e?: React.FormEvent) => {
      e?.preventDefault();
      const text = inputValue.trim();
      if (!text || isLoading) return;
      setChatError(null);
      setInputValue("");
      sendMessage({ text });
    },
    [inputValue, isLoading, sendMessage]
  );

  // Re-send the last question without adding a duplicate copy of it.
  const handleRetry = useCallback(() => {
    if (isLoading || messages.length === 0) return;
    setChatError(null);
    regenerate().catch(() => {});
  }, [isLoading, messages.length, regenerate]);

  const handleStartOver = useCallback(() => {
    clearLocalPermitState();
    window.location.assign(window.location.pathname);
  }, []);

  // ── Voice input ───────────────────────────────────────────────────────────

  type SpeechRecognitionInstance = {
    continuous: boolean;
    interimResults: boolean;
    lang: string;
    onresult: (event: { results: Iterable<{ 0: { transcript: string }; length: number }> }) => void;
    onend: () => void;
    onerror: (event: { error: string }) => void;
    start: () => void;
    stop: () => void;
  };
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);

  const toggleMic = useCallback(() => {
    if (!speechSupported) return;
    setMicError(null);

    if (isListening) {
      recognitionRef.current?.stop();
      setIsListening(false);
      return;
    }

    const Win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const SpeechRecognition = Win.SpeechRecognition ?? Win.webkitSpeechRecognition;
    if (!SpeechRecognition) return;

    const rec = new SpeechRecognition();
    rec.continuous = false;
    rec.interimResults = false;
    rec.lang = langMap[language];

    rec.onresult = (event) => {
      const transcript = Array.from(event.results)
        .map((r) => r[0].transcript)
        .join("");
      setInputValue((prev) => (prev ? `${prev} ${transcript}` : transcript));
      setMicError(null);
    };

    rec.onend = () => setIsListening(false);

    rec.onerror = (event) => {
      setIsListening(false);
      const code = event.error;
      if (code === "not-allowed" || code === "permission-denied") {
        setMicError(
          "Microphone access was denied. Please allow microphone access in your browser settings and try again."
        );
      } else if (code === "no-speech") {
        setMicError("No speech was detected. Please try again or type your answer.");
      } else if (code === "network") {
        setMicError("Voice recognition requires an internet connection.");
      } else {
        setMicError("Voice input stopped unexpectedly. Please type your answer.");
      }
    };

    recognitionRef.current = rec;

    try {
      rec.start();
      setIsListening(true);
    } catch {
      setMicError("Could not start microphone. Please type your answer instead.");
    }
  }, [language, isListening, speechSupported]);

  // ── Derived: can the user download? What's missing? ───────────────────────
  const missingFields: string[] = [];
  if (!permitData.catering_dba) missingFields.push(t.missingDba);
  if (!permitData.owner_name) missingFields.push(t.missingOwner);
  if (!permitData.owner_phone) missingFields.push(t.missingPhone);
  if (!permitData.owner_email) missingFields.push(t.missingEmail);
  if (permitData.menu_items.length === 0) missingFields.push(t.missingMenu);

  const canDownload = missingFields.length === 0;
  const totalFieldsCount = Object.keys(DEFAULT_PERMIT_DATA).length;

  const handleSaveProgress = async () => {
    if (!session) return;
    setSaveState({ status: "saving" });
    setLinkCopied(false);
    try {
      const res = await savePermitProgress({
        session,
        messages: sanitizePermitMessages(messages),
        language,
        missingFields,
        totalFieldsCount,
      });
      if (res.ok) {
        setSaveState({ status: "saved", url: res.resumeUrl, emailed: res.emailed });
        if (notice === "localOnly") setNotice(null);
      } else {
        setSaveState({ status: "error", message: res.error });
      }
    } catch {
      setSaveState({
        status: "error",
        message: "We couldn't reach our server. Your progress is still saved on this device — please try again in a minute.",
      });
    }
  };

  const handleCopyLink = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setLinkCopied(true);
      setTimeout(() => setLinkCopied(false), 2500);
    } catch {
      // Clipboard blocked — the link is selectable text, so they can copy it by hand.
    }
  };

  const handleDownload = async () => {
    if (!canDownload) return;
    setDownloadError(null);
    setUnprintable([]);
    setIsDownloading(true);
    try {
      const { generatePermitPdf } = await import("@/lib/catering-permit-pdf");
      const bytes = await generatePermitPdf(permitData, {
        onUnsupportedText: (fields) => setUnprintable(fields),
      });
      const blob = new Blob([bytes.buffer as ArrayBuffer], {
        type: "application/pdf",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "catering-permit-application.pdf";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);

      // Notify the team (and ask for feedback) once per application, not on
      // every re-download.
      if (session && readJson<string>(DOWNLOAD_NOTIFIED_KEY) !== session.sessionId) {
        writeJson(DOWNLOAD_NOTIFIED_KEY, session.sessionId);
        notifyPermitSession({ ...session, language }, permitData, missingFields, totalFieldsCount).catch(console.error);
      }
    } catch (err) {
      setDownloadError(
        err instanceof Error
          ? `PDF error: ${err.message}`
          : "Could not generate the PDF. Please try again."
      );
    } finally {
      setIsDownloading(false);
    }
  };

  const lastMessage = messages[messages.length - 1];
  const canRetry = Boolean(lastMessage) && !isLoading;

  const noticeText =
    notice === "resumed" ? t.resumedNotice : notice === "notFound" ? t.resumeNotFound : notice === "localOnly" ? t.localOnly : null;

  // ─── render ───────────────────────────────────────────────────────────────
  return (
    <div className="max-w-5xl mx-auto px-4 py-8">
      {/* Header */}
      <div className="mb-8">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold text-slate-900">
              {t.title}
            </h1>
            <p className="text-slate-600 mt-1">
              {t.subtitle} <span className="font-semibold text-emerald-600 bg-emerald-50 px-2 py-0.5 rounded ml-2">{t.pricingTrial}</span>
            </p>
          </div>
          {(messages.length > 0 || session) && (
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="text-slate-400 hover:text-red-500 flex items-center gap-1.5 shrink-0 mt-1"
                  data-testid="permit-start-over"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {t.startOver}
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>{t.startOverTitle}</AlertDialogTitle>
                  <AlertDialogDescription>{t.startOverBody}</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>{t.cancel}</AlertDialogCancel>
                  <AlertDialogAction
                    onClick={handleStartOver}
                    className="bg-red-600 hover:bg-red-700"
                    data-testid="permit-start-over-confirm"
                  >
                    {t.startOverConfirm}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          )}
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Label className="text-slate-700 font-medium">{t.languageLabel}</Label>
          <div className="flex gap-2">
            {PERMIT_LANGUAGES.map(({ code, label }) => (
              <Button
                key={code}
                type="button"
                variant={language === code ? "default" : "outline"}
                size="sm"
                onClick={() => setLanguage(code)}
                data-testid={`lang-${code}`}
              >
                {label}
              </Button>
            ))}
          </div>
        </div>

        {noticeText && (
          <div
            className={cn(
              "mt-4 flex items-start gap-2 rounded-xl border px-3 py-2 text-sm",
              notice === "resumed"
                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                : "border-amber-200 bg-amber-50 text-amber-800"
            )}
            data-testid="permit-notice"
          >
            <Info className="h-4 w-4 shrink-0 mt-0.5" />
            <span className="flex-1">{noticeText}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="text-xs underline opacity-70 hover:opacity-100"
            >
              ✕
            </button>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        {/* Main interactive area (Form or Chat) */}
        <div className="lg:col-span-2 space-y-3">

          {!restored ? (
            <div className="rounded-2xl border bg-white p-8 flex justify-center">
              <Loader2 className="h-5 w-5 animate-spin text-slate-400" />
            </div>
          ) : !session ? (
            // Intake Form
            <div className="rounded-2xl border bg-white p-8">
              <div className="max-w-md mx-auto">
                <h2 className="text-xl font-bold text-slate-900 mb-2">{t.intakeTitle}</h2>
                <p className="text-slate-500 text-sm mb-6">{t.intakeSubtitle}</p>

                <form onSubmit={handleIntakeSubmit} className="space-y-4">
                  <div className="space-y-2">
                    <Label htmlFor="businessName">{t.intakeBusinessName} <span className="text-red-500">*</span></Label>
                    <Input
                      id="businessName"
                      required
                      value={intakeForm.businessName}
                      onChange={(e) => setIntakeForm(prev => ({...prev, businessName: e.target.value}))}
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="ownerName">{t.intakeOwnerName} <span className="text-red-500">*</span></Label>
                    <Input
                      id="ownerName"
                      required
                      value={intakeForm.ownerName}
                      onChange={(e) => setIntakeForm(prev => ({...prev, ownerName: e.target.value}))}
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="email">{t.intakeEmail} <span className="text-red-500">*</span></Label>
                    <Input
                      id="email"
                      type="email"
                      required
                      value={intakeForm.email}
                      onChange={(e) => setIntakeForm(prev => ({...prev, email: e.target.value}))}
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="phone">{t.intakePhone} <span className="text-red-500">*</span></Label>
                    <Input
                      id="phone"
                      type="tel"
                      required
                      value={intakeForm.phone}
                      onChange={(e) => setIntakeForm(prev => ({...prev, phone: e.target.value}))}
                    />
                  </div>

                  <div className="flex items-start space-x-3 pt-4 pb-2">
                    <Checkbox
                      id="consent"
                      checked={intakeForm.consent}
                      onCheckedChange={(checked) => setIntakeForm(prev => ({...prev, consent: checked === true}))}
                    />
                    <div className="grid gap-1.5 leading-none">
                      <label
                        htmlFor="consent"
                        className="text-sm text-slate-500 font-medium leading-tight cursor-pointer"
                      >
                        {t.intakeConsent} <span className="text-red-500">*</span>
                      </label>
                    </div>
                  </div>

                  <Button
                    type="submit"
                    className="w-full"
                    data-testid="permit-intake-submit"
                    disabled={isStarting || !intakeForm.businessName || !intakeForm.ownerName || !intakeForm.email || !intakeForm.phone || !intakeForm.consent}
                  >
                    {isStarting ? (
                      <>
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        {t.starting}
                      </>
                    ) : (
                      t.intakeStartChat
                    )}
                  </Button>
                </form>
              </div>
            </div>
          ) : (
            // Active Chat Interface
            <div className="rounded-2xl border bg-white min-h-[320px] max-h-[480px] flex flex-col overflow-hidden">
                <div className="flex-1 overflow-y-auto p-4 space-y-4" data-testid="permit-chat-log">

                  {/* Welcome message — shown only before first exchange */}
                  {messages.length === 0 && (
                    <div className="flex justify-start">
                      <div className="max-w-[88%] rounded-2xl px-4 py-3 text-sm bg-slate-100 text-slate-900 space-y-2">
                        <p className="font-semibold">
                          {t.welcomeGreeting}
                        </p>
                        <p>
                          {t.welcomeIntro}
                        </p>
                        <p>
                          {t.welcomeQuestion}
                        </p>
                        <p className="text-slate-500 text-xs flex items-center gap-1">
                          <ChevronDown className="h-3 w-3" />
                          {t.typeOrSpeak}
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Chat messages */}
                  {messages.map((m) => {
                    const textParts = m.parts.filter(
                      (p): p is { type: "text"; text: string } => p.type === "text" && Boolean((p as { text?: string }).text)
                    );
                    if (textParts.length === 0) return null;
                    return (
                      <div
                        key={m.id}
                        className={cn(
                          "flex",
                          m.role === "user" ? "justify-end" : "justify-start"
                        )}
                      >
                        <div
                          className={cn(
                            "max-w-[85%] rounded-2xl px-4 py-2 text-sm",
                            m.role === "user"
                              ? "bg-emerald-600 text-white"
                              : "bg-slate-100 text-slate-900"
                          )}
                        >
                          {textParts.map((p, i) => (
                            <p key={i} className="whitespace-pre-wrap">
                              {renderMarkdown(p.text)}
                            </p>
                          ))}
                        </div>
                      </div>
                    );
                  })}

                  {/* Loading indicator */}
                  {isLoading && (
                    <div className="flex justify-start">
                      <div className="bg-slate-100 rounded-2xl px-4 py-2">
                        <Loader2 className="w-4 h-4 animate-spin text-slate-500" />
                      </div>
                    </div>
                  )}

                  {/* Error message with retry */}
                  {chatError && !isLoading && (
                    <div className="flex justify-start">
                      <div className="max-w-[85%] rounded-2xl px-4 py-3 text-sm bg-red-50 border border-red-200 text-red-800 space-y-2">
                        <div className="flex items-start gap-2">
                          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                          <span>{chatError}</span>
                        </div>
                        {canRetry && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={handleRetry}
                            className="border-red-300 text-red-700 hover:bg-red-100 h-7 flex items-center gap-1.5"
                          >
                            <RefreshCw className="h-3 w-3" />
                            {t.tryAgain}
                          </Button>
                        )}
                      </div>
                    </div>
                  )}
                {/* End of messages ref inside scrollable container */}
                <div ref={messagesEndRef} className="h-4 shrink-0" />
              </div>

              {/* Fixed bottom area for input and errors */}
              <div className="p-4 pt-2 bg-white border-t border-slate-100 flex flex-col shrink-0 gap-3 mt-auto">
                {/* Mic error banner */}
                {micError && (
                  <div className="flex items-start gap-2 text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
                    <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                    <span>{micError}</span>
                  </div>
                )}

                {/* Input row */}
                <form onSubmit={handleSubmit} className="flex items-end gap-2 relative m-0">
                {speechSupported && (
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    onClick={toggleMic}
                    className={cn(isListening && "bg-red-100 border-red-300", "mb-[2px]")}
                    aria-label={isListening ? "Stop listening" : "Start voice input"}
                    data-testid="speech-toggle"
                  >
                    {isListening ? (
                      <MicOff className="h-4 w-4 text-red-600" />
                    ) : (
                      <Mic className="h-4 w-4" />
                    )}
                  </Button>
                )}
                <Textarea
                  value={inputValue}
                  onChange={(e) => setInputValue(e.target.value)}
                  placeholder={t.placeholder}
                  className="flex-1 min-h-[60px] resize-y"
                  disabled={isLoading}
                  data-testid="permit-chat-input"
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      handleSubmit(e);
                    }
                  }}
                />
                <Button
                  type="submit"
                  disabled={isLoading || !inputValue.trim()}
                  data-testid="permit-chat-send"
                  className="mb-[2px]"
                  aria-label="Send"
                >
                  <Send className="h-4 w-4" />
                </Button>
              </form>
              </div>
            </div>
          )}
        </div>

        {/* Sidebar: form summary + download */}
    <div className="space-y-4">
          <div className="rounded-2xl border bg-slate-50 p-4">
            <h2 className="font-semibold text-slate-900 mb-3">{t.appSoFar}</h2>
            <dl className="space-y-2 text-sm">
              <div>
                <dt className="text-slate-500">{t.fieldDba}</dt>
                <dd className="font-medium text-slate-900">
                  {permitData.catering_dba || "—"}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">{t.fieldOwner}</dt>
                <dd className="font-medium text-slate-900">
                  {permitData.owner_name || "—"}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">{t.fieldPhoneEmail}</dt>
                <dd className="font-medium text-slate-900">
                  {permitData.owner_phone || "—"} / {permitData.owner_email || "—"}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">{t.fieldMenu}</dt>
                <dd className="font-medium text-slate-900" data-testid="permit-summary-menu">
                  {permitData.menu_items.length > 0
                    ? permitData.menu_items.map((i) => i.food).join(", ")
                    : "—"}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">{t.fieldHost}</dt>
                <dd className="font-medium text-slate-900">
                  {permitData.pff_name}, {permitData.pff_address}
                </dd>
              </div>
            </dl>
          </div>

          {/* Download button */}
          <Button
            disabled={!canDownload || isDownloading}
            className="w-full bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60"
            data-testid="permit-download-pdf"
            onClick={handleDownload}
          >
            {isDownloading ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <Download className="mr-2 h-4 w-4" />
            )}
            {t.downloadBtn}
          </Button>

          {/* Save progress → resume link (works on any device) */}
          {session && (
            <div className="space-y-2">
              <Button
                variant="outline"
                className="w-full text-slate-700 border-slate-300 hover:bg-slate-100"
                disabled={isDownloading || isLoading || saveState.status === "saving"}
                onClick={handleSaveProgress}
                data-testid="permit-save-progress"
              >
                {saveState.status === "saving" ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Save className="mr-2 h-4 w-4" />
                )}
                {saveState.status === "saving" ? t.saving : t.saveBtn}
              </Button>
              <p className="text-xs text-slate-500">{t.autoSaveNote}</p>

              {saveState.status === "saved" && (
                <div
                  className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900 space-y-2"
                  data-testid="permit-save-result"
                >
                  <p className="font-semibold flex items-center gap-1.5">
                    <Check className="h-4 w-4" />
                    {t.savedTitle}
                  </p>
                  <p className="text-xs">{t.savedBody}</p>
                  <div className="flex items-center gap-2">
                    <input
                      readOnly
                      value={saveState.url}
                      onFocus={(e) => e.currentTarget.select()}
                      className="min-w-0 flex-1 rounded-md border border-emerald-200 bg-white px-2 py-1 text-xs text-slate-700"
                      data-testid="permit-resume-url"
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 shrink-0 border-emerald-300"
                      onClick={() => handleCopyLink(saveState.url)}
                    >
                      {linkCopied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                      <span className="ml-1">{linkCopied ? t.copied : t.copyLink}</span>
                    </Button>
                  </div>
                  <p className="text-xs">
                    {saveState.emailed ? t.savedEmailed.replace("{email}", session.email) : t.emailNotSent}
                  </p>
                </div>
              )}

              {saveState.status === "error" && (
                <div className="flex items-start gap-2 text-sm text-red-700 bg-red-50 border border-red-200 rounded-xl px-3 py-2">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{saveState.message}</span>
                </div>
              )}
            </div>
          )}

          {/* Missing fields hint — shown when button is disabled */}
          {!canDownload && missingFields.length > 0 && (
            <div className="text-xs text-slate-500 bg-slate-100 rounded-xl px-3 py-2 space-y-1">
              <p className="font-medium text-slate-600">{t.stillNeeded}</p>
              <ul className="list-disc list-inside space-y-0.5">
                {missingFields.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Download error */}
          {downloadError && (
            <div className="flex items-start gap-2 text-sm text-red-700 bg-red-50 border border-red-200 rounded-xl px-3 py-2">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{downloadError}</span>
            </div>
          )}

          {/* Text the PDF font could not print (e.g. Chinese characters) */}
          {unprintable.length > 0 && (
            <div className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 space-y-1" data-testid="permit-unprintable">
              <p>{t.unsupportedText}</p>
              <ul className="list-disc list-inside text-xs">
                {unprintable.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
            </div>
          )}

          <p className="text-xs text-slate-500">
            {t.footerNote} <br/><span className="font-semibold text-emerald-600">{t.pricingTrial}</span>
          </p>
        </div>
      </div>
    </div>
  );
}
