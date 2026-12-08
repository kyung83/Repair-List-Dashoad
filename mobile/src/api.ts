import * as SecureStore from 'expo-secure-store';
import {fetch} from 'expo/fetch';
import {Platform} from 'react-native';
import type {Result,User} from './types';
import {serverOrigin} from './model';

const mode=process.env.EXPO_PUBLIC_APP_MODE==='live'?'live':'practice';
const configured=process.env.EXPO_PUBLIC_API_URL??'';
const origin=mode==='live'?serverOrigin(configured):'';
const tokenKey='norlo-repairs.session.v1';
let token:string|null=null;
export const liveMode=mode==='live';
export class SessionExpired extends Error{}
export async function restoreToken(){if(!liveMode||Platform.OS==='web')return null;token=await SecureStore.getItemAsync(tokenKey);return token;}
export async function forgetToken(){token=null;if(Platform.OS!=='web')await SecureStore.deleteItemAsync(tokenKey);}
export async function request<T=Result>(path:string,options:{method?:string;body?:unknown;raw?:Blob;contentType?:string}={}):Promise<T>{
  if(!liveMode)throw new Error('Practice mode does not connect to the dashboard.');
  if(Platform.OS==='web')throw new Error('Use an installed staff build for live access.');
  if(!path.startsWith('/')||path.startsWith('//')||path.includes('..'))throw new Error('Invalid app endpoint.');
  const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),25000);
  try{
    const response=await fetch(origin+'/api/mobile/v1'+path,{method:options.method??'GET',redirect:'error',credentials:'omit',signal:controller.signal,
      headers:{...(token?{Authorization:`Bearer ${token}`}:{ } ),...(options.raw?{'Content-Type':options.contentType??'image/jpeg'}:options.body?{'Content-Type':'application/json'}:{})},
      body:options.raw??(options.body?JSON.stringify(options.body):undefined)});
    const payload=await response.json() as T&{error?:string};
    if(response.status===401&&path!=='/session'){await forgetToken();throw new SessionExpired('Your session expired. Sign in again to continue your shift.');}
    if(!response.ok)throw new Error(payload.error??'The server could not save this change.');
    return payload;
  }catch(error){if(error instanceof Error&&error.name==='AbortError')throw new Error('Connection timed out. Refresh before trying this change again.');throw error;}finally{clearTimeout(timeout)}
}
export async function signIn(username:string,password:string){
  const result=await request<{token:string;user:User;writesEnabled:boolean}>('/session',{method:'POST',body:{username,password}});
  try{await SecureStore.setItemAsync(tokenKey,result.token,{keychainAccessible:SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY});token=result.token;}catch{token=result.token;try{await request('/session',{method:'DELETE'})}finally{await forgetToken()}throw new Error('This device could not securely save the sign-in.');}
  return result;
}
export async function signOut(){try{if(token)await request('/session',{method:'DELETE'})}finally{await forgetToken()}}
export function photoSource(path:string){if(!path.startsWith('/api/photos/'))throw new Error('Invalid photo URL.');return {uri:origin+'/api/mobile/v1/photo/'+path.slice('/api/photos/'.length),headers:{Authorization:`Bearer ${token??''}`}};}
