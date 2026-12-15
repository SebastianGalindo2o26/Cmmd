export function assertDemoRuntime(version = process.versions.node) {
  const [major, minor] = version.replace(/^v/, '').split('.').map(Number);
  if (!Number.isInteger(major) || !Number.isInteger(minor) || major < 22 || (major === 22 && minor < 12)) {
    throw new Error(`Node ${version} no es compatible con esta demo. Usa Node 22.12.0 o superior; en Vercel selecciona 22.x.`);
  }
}
