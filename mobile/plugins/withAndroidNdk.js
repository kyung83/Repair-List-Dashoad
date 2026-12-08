const {withProjectBuildGradle}=require('expo/config-plugins');

// SDK 58's default NDK revision is no longer on the current hosted runner.
// Pin the installed r27 patch release instead of downloading an obsolete archive.
module.exports=function withAndroidNdk(config){
  return withProjectBuildGradle(config,project=>{
    if(project.modResults.language!=='groovy')throw new Error('The Android NDK configuration requires the generated Groovy project.');
    const marker='// Norlo Repairs: pinned Android r27 toolchain';
    if(!project.modResults.contents.includes(marker)){
      const target='apply plugin: "expo-root-project"';
      if(!project.modResults.contents.includes(target))throw new Error('Expo root project plugin was not found.');
      project.modResults.contents=project.modResults.contents.replace(target,marker+'\next.ndkVersion = "27.3.13750724"\n\n'+target);
    }
    return project;
  });
};
