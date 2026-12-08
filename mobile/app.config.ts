import type {ExpoConfig} from 'expo/config';

const live=process.env.EXPO_PUBLIC_APP_MODE==='live';
const server=process.env.EXPO_PUBLIC_API_URL??'';
if(live&&!/^https:\/\/[^/]+$/.test(server))throw new Error('A reviewed HTTPS server origin is required for a live build.');
const config:ExpoConfig={
  name:live?'Norlo Repairs':'Norlo Repairs · Practice',slug:'norlo-repairs',version:'0.1.0',
  orientation:'default',scheme:'norlorepairs',userInterfaceStyle:'light',
  icon:'./assets/icon.png',
  ios:{supportsTablet:true,bundleIdentifier:live?'com.northernlogistics.norlorepairs':'com.northernlogistics.norlorepairs.practice',infoPlist:{ITSAppUsesNonExemptEncryption:false}},
  android:{package:live?'com.northernlogistics.norlorepairs':'com.northernlogistics.norlorepairs.practice',versionCode:1,
    adaptiveIcon:{foregroundImage:'./assets/adaptive-icon.png',backgroundColor:'#143f36'},
    blockedPermissions:['android.permission.RECORD_AUDIO','android.permission.READ_MEDIA_VIDEO']},
  plugins:['./plugins/withAndroidNdk',['expo-splash-screen',{image:'./assets/icon.png',imageWidth:180,backgroundColor:'#143f36'}],['expo-secure-store',{configureAndroidBackup:true}],['expo-image-picker',{
    cameraPermission:'Take repair photos for the selected job.',photosPermission:'Attach a repair photo you select.',microphonePermission:false,
  }]],
  extra:{mode:live?'live':'practice',apiUrl:live?server:''},
  web:{favicon:'./assets/icon.png'},
};
export default config;
