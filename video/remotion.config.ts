import {Config} from '@remotion/cli/config';

// GPUの無いクラウド環境でも three.js を描画できるよう SwiftShader(ANGLE) を使う。
// GPU搭載マシンでは 'angle' に変更すると大幅に高速化します。
Config.setChromiumOpenGlRenderer('swangle');
Config.setVideoImageFormat('jpeg');
Config.setJpegQuality(95);
Config.setCodec('h264');
Config.setCrf(16);
Config.setPixelFormat('yuv420p');
Config.setOverwriteOutput(true);
if (process.env.REMOTION_BROWSER) {
  Config.setBrowserExecutable(process.env.REMOTION_BROWSER);
}
