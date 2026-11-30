/**
 * Call-forwarding steps a client follows to send their existing business line to their AI number.
 * Pure — no imports (used by the client portal).
 */

export interface ForwardingStep {
  label: string;
  /** What to dial, exactly, when the step is a dial code. */
  dial?: string;
}

export interface CarrierGuide {
  carrier: string;
  steps: ForwardingStep[];
}

export function forwardingGuide(aiNumber: string): CarrierGuide[] | null {
  const d = (aiNumber || "").replace(/\D/g, "");
  const ten = d.length === 11 && d.startsWith("1") ? d.slice(1) : d.length === 10 ? d : "";
  if (!ten) return null;
  const dashed = `${ten.slice(0, 3)}-${ten.slice(3, 6)}-${ten.slice(6)}`;
  const gsm = `1${ten}`;

  return [
    {
      carrier: "Verizon",
      steps: [
        { label: "Only calls you miss or can't take (recommended): dial", dial: `*71 ${dashed}` },
        { label: "Every call: dial", dial: `*72 ${dashed}` },
        { label: "To turn forwarding off: dial", dial: "*73" },
      ],
    },
    {
      carrier: "AT&T or T-Mobile",
      steps: [
        { label: "Only calls you miss or can't take (recommended): dial", dial: `**004*${gsm}#` },
        { label: "Every call: dial", dial: `**21*${gsm}#` },
        { label: "To turn off missed-call forwarding: dial", dial: "##004#" },
        { label: "To turn off every-call forwarding: dial", dial: "##21#" },
      ],
    },
    {
      carrier: "Landline or other carrier",
      steps: [
        { label: "Most landlines forward every call with", dial: `*72 ${dashed}` },
        { label: "Turn it off with", dial: "*73" },
        { label: "For missed calls only, ask your phone company to set \"forward on busy / no answer\" to your AI number." },
      ],
    },
    {
      carrier: "Office phone system (RingCentral, Google Voice, Grasshopper and similar)",
      steps: [
        { label: "In your phone system's settings, open call handling or call forwarding for your main number." },
        { label: "Add your AI number as the forwarding destination:", dial: dashed },
        { label: "Choose when to forward: after-hours, when nobody answers, or always." },
      ],
    },
  ];
}
