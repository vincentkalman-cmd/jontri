/** Fixed layered glows + grain behind app pages. Decorative only. */
export function AppBackdrop() {
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      <div className="absolute -left-40 -top-40 h-[620px] w-[620px] rounded-full bg-[radial-gradient(circle,rgba(53,224,194,0.16),transparent_65%)]" />
      <div className="absolute -bottom-56 -right-40 h-[720px] w-[720px] rounded-full bg-[radial-gradient(circle,rgba(62,224,143,0.12),transparent_65%)]" />
      <div className="absolute left-1/3 top-1/3 h-[480px] w-[480px] rounded-full bg-[radial-gradient(circle,rgba(53,224,194,0.05),transparent_70%)]" />
      <div className="app-grain absolute inset-0" />
    </div>
  );
}
