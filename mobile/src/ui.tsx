import React from 'react';
import {ActivityIndicator,KeyboardAvoidingView,Modal,Platform,Pressable,ScrollView,StyleSheet,Text,TextInput,View,type KeyboardTypeOptions} from 'react-native';

export const c={ink:'#173e35',green:'#216151',gold:'#e3b64c',bg:'#f2f5f1',muted:'#61736b',line:'#dbe3dc',red:'#a83b32',white:'#fff'};
export function Button({label,onPress,disabled=false,kind='primary'}:{label:string;onPress:()=>void;disabled?:boolean;kind?:'primary'|'secondary'|'danger'}){
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{disabled}} disabled={disabled} onPress={onPress} style={({pressed})=>[s.button,kind==='secondary'?s.secondary:kind==='danger'?s.danger:s.primary,(disabled||pressed)&&{opacity:.5}]}><Text style={[s.buttonText,kind!=='primary'&&{color:kind==='danger'?c.red:c.ink}]}>{label}</Text></Pressable>;
}
export function Field({label,value,onChange,placeholder='',multiline=false,secure=false,keyboard='default'}:{label:string;value:string;onChange:(value:string)=>void;placeholder?:string;multiline?:boolean;secure?:boolean;keyboard?:KeyboardTypeOptions}){
  return <View style={{gap:6}}><Text style={s.label}>{label}</Text><TextInput accessibilityLabel={label} value={value} onChangeText={onChange} placeholder={placeholder} placeholderTextColor="#86938b" secureTextEntry={secure} autoCapitalize={secure||label.toLowerCase().includes('username')?'none':'sentences'} autoCorrect={!secure} keyboardType={keyboard} multiline={multiline} style={[s.input,multiline&&{height:105,textAlignVertical:'top'}]}/></View>;
}
export function Card({children}:{children:React.ReactNode}){return <View style={s.card}>{children}</View>}
export function Empty({title,detail}:{title:string;detail?:string}){return <View style={s.empty}><Text style={s.h3}>{title}</Text>{detail&&<Text style={s.body}>{detail}</Text>}</View>}
export function Tag({text,danger=false}:{text:string;danger?:boolean}){return <View style={[s.tag,danger&&{backgroundColor:'#fbe9e4'}]}><Text style={[s.tagText,danger&&{color:c.red}]}>{text}</Text></View>}
export function Sheet({title,children,onClose,busy=false}:{title:string;children:React.ReactNode;onClose:()=>void;busy?:boolean}){
  return <Modal visible transparent animationType="slide" onRequestClose={()=>{if(!busy)onClose()}}><KeyboardAvoidingView behavior={Platform.OS==='ios'?'padding':undefined} style={s.backdrop}><View style={s.sheet}><View style={s.row}><Text style={[s.h2,{flex:1}]}>{title}</Text><Button label="Close" kind="secondary" disabled={busy} onPress={onClose}/></View><ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{gap:16,paddingBottom:30}}>{children}</ScrollView></View></KeyboardAvoidingView></Modal>;
}
export function Loading(){return <View style={s.empty}><ActivityIndicator color={c.green}/><Text style={s.body}>Loading your work…</Text></View>}
export const s=StyleSheet.create({
  fill:{flex:1,backgroundColor:c.bg},page:{padding:20,gap:16,paddingBottom:32},row:{flexDirection:'row',alignItems:'center',gap:10,flexWrap:'wrap'},
  between:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:12},
  h1:{fontSize:29,fontWeight:'800',color:c.ink,letterSpacing:-.7},h2:{fontSize:22,fontWeight:'800',color:c.ink,letterSpacing:-.4},h3:{fontSize:17,fontWeight:'700',color:c.ink},
  eyebrow:{fontSize:11,fontWeight:'800',letterSpacing:1.8,color:c.green},body:{fontSize:14,lineHeight:21,color:c.muted},small:{fontSize:12,lineHeight:18,color:c.muted},
  card:{padding:18,borderWidth:1,borderColor:c.line,borderRadius:16,backgroundColor:'white',gap:12},
  button:{minHeight:48,paddingVertical:12,paddingHorizontal:17,borderRadius:11,alignItems:'center',justifyContent:'center'},
  primary:{backgroundColor:c.green},secondary:{backgroundColor:'#edf2ed',borderWidth:1,borderColor:c.line},danger:{backgroundColor:'#fff0ed',borderWidth:1,borderColor:'#e9bab2'},
  buttonText:{fontSize:14,fontWeight:'800',color:'white'},label:{fontSize:12,fontWeight:'700',color:c.ink},
  input:{minHeight:49,borderWidth:1,borderColor:'#bfcfc4',borderRadius:11,padding:13,fontSize:16,color:c.ink,backgroundColor:'white'},
  empty:{alignItems:'center',justifyContent:'center',padding:28,gap:12,minHeight:150},tag:{alignSelf:'flex-start',paddingVertical:5,paddingHorizontal:9,borderRadius:7,backgroundColor:'#e9f1e9'},tagText:{fontSize:10,fontWeight:'800',color:c.green,letterSpacing:.3},
  backdrop:{flex:1,backgroundColor:'#071e16aa',justifyContent:'flex-end',alignItems:'center'},sheet:{width:'100%',maxWidth:650,maxHeight:'92%',borderTopLeftRadius:24,borderTopRightRadius:24,backgroundColor:c.bg,padding:22,gap:20},
  divider:{height:1,backgroundColor:c.line},banner:{paddingHorizontal:18,paddingVertical:9,backgroundColor:'#fff0cf'},bannerText:{fontSize:12,lineHeight:18,color:'#6f5014',fontWeight:'600'},
});
