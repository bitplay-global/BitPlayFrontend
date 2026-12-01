// Temporary polyfill for Node versions that do not support Array.prototype.toReversed (Node < 20)
// This unblocks Metro from using toReversed internally during bundling.
if (!Array.prototype.toReversed) {
  Object.defineProperty(Array.prototype, 'toReversed', {
    value: function () {
      return this.slice().reverse();
    },
    writable: true,
    configurable: true,
  });
}

const { getDefaultConfig, mergeConfig } = require('@react-native/metro-config');

/**
 * Metro configuration
 * https://reactnative.dev/docs/metro
 *
 * @type {import('@react-native/metro-config').MetroConfig}
 */
const defaultConfig = getDefaultConfig(__dirname);

/**
 * The local @mmp/react-native package is linked into node_modules. When the
 * project is built from a substituted drive (X:\ -> D:\..., used locally to
 * keep native paths short) the link resolves outside the project root and
 * Metro refuses it. Watch its real folder only in that case; on CI and normal
 * checkouts this returns [] exactly as before.
 */
function linkedOutsideRoot() {
  const fs = require('fs');
  const path = require('path');
  const out = [];
  try {
    const real = fs.realpathSync(path.join(__dirname, 'node_modules', '@mmp', 'react-native'));
    if (!real.toLowerCase().startsWith(path.resolve(__dirname).toLowerCase())) out.push(real);
  } catch {
    /* not installed */
  }
  return out;
}
const config = {
  transformer: {
    ...defaultConfig.transformer,
    babelTransformerPath: require.resolve('react-native-svg-transformer'),
  },
  resolver: {
    sourceExts: [
      'js',
      'jsx',
      'json',
      'ts',
      'tsx',
      'cjs',
      'svg',
    ],
    ...defaultConfig.resolver,
    assetExts: defaultConfig.resolver.assetExts.filter((ext) => ext !== 'svg'),
    sourceExts: [...defaultConfig.resolver.sourceExts, 'svg'],
    blockList: [
      // Exclude unnecessary directories to reduce file watchers
      /node_modules\/.*\/android\/.*/,
      /node_modules\/.*\/ios\/.*/,
      /node_modules\/.*\/\.git\/.*/,
      /node_modules\/.*\/docs\/.*/,
      /node_modules\/.*\/example\/.*/,
      /node_modules\/.*\/examples\/.*/,
      /node_modules\/.*\/test\/.*/,
      /node_modules\/.*\/tests\/.*/,
      /node_modules\/.*\/\.vscode\/.*/,
      /node_modules\/.*\/\.idea\/.*/,
      /node_modules\/react-native-fbsdk-next\/lib\/.*/,
      /node_modules\/react-native-fbsdk-next\/src\/.*/,
    ],
  },
  watchFolders: linkedOutsideRoot(),
  // Low-RAM machines: METRO_MAX_WORKERS=2 stops the release bundle step from
  // running out of memory while Gradle is also running. Unset = Metro default.
  ...(process.env.METRO_MAX_WORKERS ? { maxWorkers: Number(process.env.METRO_MAX_WORKERS) } : {}),
};

module.exports = mergeConfig(defaultConfig, config);
