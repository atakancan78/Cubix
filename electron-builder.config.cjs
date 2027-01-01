/**
 * Set CUBIX_GITHUB_REPO=owner/name (GitHub Actions does this in release.yml) so that installed copies look for updates there.
 * Without it the build has no update source and says so in the settings.
 * CUBIX_UPDATE_URL uses any web server instead of GitHub (also used to test updates).
 * CUBIX_TEST_BUILD=1 leaves the debugging port usable for the end-to-end tests. Never publish such a build.
 */
const [owner, repo] = (process.env.CUBIX_GITHUB_REPO ?? '').split('/')
const test = process.env.CUBIX_TEST_BUILD === '1'
module.exports = {
  appId: 'app.cubix.desktop',
  productName: 'Cubix',
  ...(process.env.CUBIX_VERSION ? { extraMetadata: { version: process.env.CUBIX_VERSION } } : {}),
  copyright: 'Copyright © 2026 Cubix contributors',
  directories: { output: process.env.CUBIX_DIST ?? 'dist', buildResources: 'build' },
  files: ['out/**', 'package.json', '!**/*.map', '!**/node_modules/**/{test,tests,docs,example,examples}/**'],
  asarUnpack: ['**/node_modules/sherpa-onnx*/**'],
  extraResources: [{ from: 'resources', to: '.', filter: ['**/*'] }, { from: '.', to: '.', filter: ['LICENSE', 'THIRD-PARTY-NOTICES.md'] }],
  electronLanguages: ['en-US', 'de', 'es', 'fr', 'it', 'pt-BR', 'zh-CN', 'ja'],
  electronFuses: { runAsNode: false, enableNodeOptionsEnvironmentVariable: test, enableNodeCliInspectArguments: test, enableEmbeddedAsarIntegrityValidation: true, onlyLoadAppFromAsar: true, enableCookieEncryption: true },
  win: { target: [{ target: 'nsis', arch: ['x64'] }], icon: 'resources/icon.ico' },
  nsis: {
    oneClick: false, perMachine: false, allowElevation: false, allowToChangeInstallationDirectory: true, deleteAppDataOnUninstall: false, include: 'build/installer.nsh',
    installerLanguages: ['en_US', 'de_DE', 'es_ES', 'fr_FR', 'it_IT', 'pt_BR', 'zh_CN', 'ja_JP'], displayLanguageSelector: false, multiLanguageInstaller: true, artifactName: 'Cubix-Setup-${version}.${ext}'
  },
  publish: process.env.CUBIX_UPDATE_URL ? { provider: 'generic', url: process.env.CUBIX_UPDATE_URL } : owner && repo ? { provider: 'github', owner, repo } : null
}
