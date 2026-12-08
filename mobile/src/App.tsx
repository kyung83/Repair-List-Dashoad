import React,{useCallback,useEffect,useRef,useState} from 'react';
import {Alert,AppState,BackHandler,Image,KeyboardAvoidingView,Platform,Pressable,RefreshControl,ScrollView,StyleSheet,Text,View,useWindowDimensions} from 'react-native';
import {SafeAreaProvider,SafeAreaView} from 'react-native-safe-area-context';
import {StatusBar} from 'expo-status-bar';
import * as Haptics from 'expo-haptics';
import * as api from './api';
import {createPractice} from './demo';
import {elapsed,isManager,isWaiting,visibleJobs} from './model';
import {Button,Card,Empty,Field,Loading,Tag,c,s} from './ui';
import {JobDetail,type Call,type Run} from './JobDetail';
import {PartsDesk} from './PartsDesk';
import type {Board,Desk,Job,Result,Shop,User} from './types';

type Tab='work'|'parts'|'alerts'|'account';
export default function App(){return <SafeAreaProvider><StaffApp/></SafeAreaProvider>}
function StaffApp(){
  const[user,setUser]=useState<User|null>(null),[practice,setPractice]=useState<ReturnType<typeof createPractice>|null>(null),[writesEnabled,setWritesEnabled]=useState(false);
  const[shop,setShop]=useState<Shop|null>(null),[board,setBoard]=useState<Board|null>(null),[desk,setDesk]=useState<Desk|null>(null),[tab,setTab]=useState<Tab>('work');
  const[selected,setSelected]=useState<string|null>(null),[scope,setScope]=useState<'mine'|'all'>('mine'),[query,setQuery]=useState(''),[busy,setBusy]=useState(false),[refreshing,setRefreshing]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState(''),[revision,setRevision]=useState(0),[lastUpdated,setLastUpdated]=useState<Date|null>(null);
  const[username,setUsername]=useState(''),[password,setPassword]=useState(''),[restoring,setRestoring]=useState(api.liveMode);
  const generation=useRef(0),actionPending=useRef(false),{width}=useWindowDimensions(),tablet=width>=900;
  const call:Call=useCallback(async <T,>(path:string,options?:{method?:string;body?:unknown;raw?:Blob;contentType?:string})=>practice?practice.request<T>(path,options):api.request<T>(path,options),[practice]);
  const refresh=useCallback(async()=>{
    if(!user)return;const current=generation.current;setRefreshing(true);
    try{
      const [nextShop,nextBoard,nextDesk]=await Promise.all([call<Shop>('/shop'),isManager(user)?call<Board>('/board'):Promise.resolve(null),isManager(user)?call<Desk>('/parts-desk'):Promise.resolve(null)]);
      if(generation.current!==current)return;setShop(nextShop);setBoard(nextBoard);setDesk(nextDesk);setLastUpdated(new Date());setError('');setRevision(r=>r+1);
    }catch(e){if(generation.current===current){setError(e instanceof Error?e.message:'Could not refresh your work.');if(e instanceof api.SessionExpired){generation.current++;setUser(null);setShop(null);setBoard(null);setDesk(null);setSelected(null);setWritesEnabled(false)}}}finally{if(generation.current===current)setRefreshing(false)}
  },[user,call]);
  useEffect(()=>{if(!api.liveMode)return;let mounted=true;void api.restoreToken().then(async token=>{if(!token)return;const result=await api.request<{user:User;writesEnabled:boolean}>('/session');if(mounted){generation.current++;setUser(result.user);setWritesEnabled(result.writesEnabled);setScope(isManager(result.user)?'all':'mine')}}).catch(async()=>{await api.forgetToken();if(mounted)setError('Please sign in to begin your shift.')}).finally(()=>{if(mounted)setRestoring(false)});return()=>{mounted=false}},[]);
  useEffect(()=>{void refresh();const interval=setInterval(()=>{if(AppState.currentState==='active'&&!actionPending.current)void refresh()},15000);const sub=AppState.addEventListener('change',state=>{if(state==='active')void refresh()});return()=>{clearInterval(interval);sub.remove()}},[refresh]);
  useEffect(()=>{const sub=BackHandler.addEventListener('hardwareBackPress',()=>{if(selected){setSelected(null);return true}if(tab!=='work'){setTab('work');return true}return false});return()=>sub.remove()},[selected,tab]);
  const run:Run=async(path,body,success)=>{
    if(actionPending.current||!writesEnabled)return null;actionPending.current=true;setBusy(true);setMessage('');setError('');
    try{const result=await call<Result>(path,{method:'POST',body});if(result.ok===false)throw Error(result.error??'The change was not saved.');setMessage(success+(practice?' (Practice only.)':''));void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(()=>undefined);await refresh();return result}
    catch(e){setError(e instanceof Error?e.message:'Change was not saved. Refresh before trying again.');if(e instanceof api.SessionExpired){generation.current++;setUser(null);setShop(null);setBoard(null);setDesk(null);setSelected(null);setWritesEnabled(false)}return null}finally{actionPending.current=false;setBusy(false)}
  };
  async function login(){
    if(!username.trim()||!password)return;setBusy(true);setError('');
    try{const result=await api.signIn(username.trim(),password);generation.current++;setPassword('');setUser(result.user);setWritesEnabled(result.writesEnabled);setScope(isManager(result.user)?'all':'mine')}
    catch(e){setError(e instanceof Error?e.message:'Sign-in failed.')}finally{setBusy(false)}
  }
  function startPractice(role:'mechanic'|'manager'){generation.current++;const session=createPractice(role);setPractice(session);setUser(session.user);setWritesEnabled(true);setScope(role==='manager'?'all':'mine');setError('');setMessage('')}
  async function logout(){
    if(actionPending.current)return;
    if(shop?.activeTimer&&api.liveMode){Alert.alert('Labor is still running','Save your labor with Done working before signing out.');return}
    setBusy(true);setError('');
    try{if(!practice)await api.signOut();generation.current++;setUser(null);setPractice(null);setWritesEnabled(false);setShop(null);setBoard(null);setDesk(null);setSelected(null);setTab('work');setMessage('');setPassword('')}
    catch(e){generation.current++;setUser(null);setPractice(null);setWritesEnabled(false);setShop(null);setBoard(null);setDesk(null);setSelected(null);setTab('work');setMessage('');setPassword('');setError(e instanceof Error?e.message:'Session was removed from this device. Sign in again if needed.')}finally{setBusy(false)}
  }
  const allJobs=board?.repairs??shop?.repairs??[],jobs=user?visibleJobs(allJobs,user,scope,query):[],job=allJobs.find(j=>j.id===selected),manager=isManager(user);
  const ready=(shop?.partRequests??[]).filter(p=>p.reservedQuantity>0),waiting=(shop?.repairs??[]).filter(j=>isWaiting(j.status));
  function openJob(id:string){setSelected(id);setTab('work')}
  if(restoring)return <SafeAreaView style={s.fill}><Loading/></SafeAreaView>;
  if(!user)return <SafeAreaView style={s.fill}><StatusBar style="dark"/><KeyboardAvoidingView style={s.fill} behavior={Platform.OS==='ios'?'padding':undefined}><ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{flexGrow:1,justifyContent:'center',padding:28,gap:22,maxWidth:540,width:'100%',alignSelf:'center'}}>
    <View style={styles.brandSquare}><Image source={require('../assets/icon.png')} style={{width:82,height:82,borderRadius:20}}/></View>
    <View><Text style={s.eyebrow}>NORTHERN LOGISTICS</Text><Text style={[s.h1,{fontSize:38,marginTop:9}]}>Norlo Repairs</Text><Text style={[s.body,{marginTop:12}]}>Your work. Your parts. One place to keep the shop moving.</Text></View>
    {error&&<Text accessibilityRole="alert" style={{color:c.red}}>{error}</Text>}
    {api.liveMode?<><Field label="Username" value={username} onChange={setUsername}/><Field label="Password" value={password} onChange={setPassword} secure/><Button label={busy?'Signing in…':'Sign in'} disabled={busy||!username.trim()||!password} onPress={()=>void login()}/><Text style={s.small}>Use your existing technician or manager account.</Text></>:<Card><Tag text="PRACTICE BUILD"/><Text style={s.h3}>Try it before the shift</Text><Text style={s.body}>These are sample jobs. Practice changes never reach your real dashboard.</Text><Button label="Try as a technician" onPress={()=>startPractice('mechanic')}/><Button label="Try as a manager" kind="secondary" onPress={()=>startPractice('manager')}/></Card>}
  </ScrollView></KeyboardAvoidingView></SafeAreaView>;
  const jobList=<ScrollView keyboardShouldPersistTaps="handled" refreshControl={<RefreshControl refreshing={refreshing} onRefresh={()=>void refresh()} tintColor={c.green}/>} contentContainerStyle={s.page}>
    <View><Text style={s.eyebrow}>{manager?'SHOP OVERVIEW':'YOUR SHIFT'}</Text><Text style={s.h1}>{manager?'Repair board':'My work'}</Text><Text style={s.body}>{user.displayName}{lastUpdated?` · Updated ${lastUpdated.toLocaleTimeString([],{hour:'numeric',minute:'2-digit'})}`:''}</Text></View>
    {shop?.activeTimer&&<Pressable accessibilityRole="button" onPress={()=>openJob(shop.activeTimer!.repairId)} style={styles.timerCard}><Text style={{color:'#c3d8c8',fontSize:11,fontWeight:'800',letterSpacing:1.5}}>WORKING NOW · UNIT {shop.activeTimer.unit}</Text><Text style={{color:'white',fontSize:19,fontWeight:'700'}}>{shop.activeTimer.title}</Text><Text style={{color:c.gold,fontSize:32,fontWeight:'800'}}>{elapsed(shop.activeTimer.startedAt)}</Text><Text style={{color:'#c3d8c8',fontSize:12}}>Open job to save labor or record work →</Text></Pressable>}
    {manager&&<View style={s.row}><Button label="All jobs" kind={scope==='all'?'primary':'secondary'} onPress={()=>setScope('all')}/><Button label="My work" kind={scope==='mine'?'primary':'secondary'} onPress={()=>setScope('mine')}/></View>}
    <Field label="Find a unit or repair" placeholder="Unit number, repair, or technician" value={query} onChange={setQuery}/>
    <View style={s.between}><Text style={s.h3}>{jobs.length} open job{jobs.length===1?'':'s'}</Text><Button label="Refresh" kind="secondary" disabled={refreshing} onPress={()=>void refresh()}/></View>
    {!shop&&refreshing?<Loading/>:!jobs.length?<Empty title="No matching jobs" detail="Pull down to refresh, or clear the search."/>:jobs.map(item=><Pressable accessibilityRole="button" accessibilityLabel={`Unit ${item.unit}, ${item.issue}, ${item.status}`} key={item.id} onPress={()=>openJob(item.id)} style={[styles.jobCard,selected===item.id&&{borderColor:c.green,borderWidth:2}]}><View style={s.between}><Text style={s.eyebrow}>UNIT {item.unit}</Text>{item.outOfService?<Tag text="OUT OF SERVICE" danger/>:<Tag text={item.equipmentType??'SHOP'}/>}</View><Text style={s.h3}>{item.issue}</Text><Tag text={item.status.toUpperCase()}/><Text style={s.small}>{item.assignedTo||'Unassigned'} · {item.location||'Shop'}</Text></Pressable>)}
  </ScrollView>;
  return <SafeAreaView style={[s.fill,{backgroundColor:c.ink}]} edges={['top','left','right']}><StatusBar style="light"/>
    <View style={styles.header}><View><Text style={styles.headerTitle}>Norlo Repairs</Text><Text style={styles.headerSub}>{manager?'Manager':'Technician'} · {user.displayName}</Text></View><View style={styles.initial}><Text style={{color:c.ink,fontWeight:'800'}}>{user.displayName.split(' ').map(w=>w[0]).slice(0,2).join('')}</Text></View></View>
    {!api.liveMode?<View style={s.banner}><Text style={s.bannerText}>PRACTICE MODE · Sample jobs only. Your live dashboard is unaffected.</Text></View>:!writesEnabled?<View style={s.banner}><Text style={s.bannerText}>READ-ONLY STAFF TRIAL · Make changes in the dashboard.</Text></View>:null}
    {(message||error)&&<View accessibilityRole="alert" style={[styles.notice,error&&{backgroundColor:'#fbe9e4'}]}><Text style={{color:error?c.red:c.green,fontSize:13,lineHeight:19,flex:1}}>{error||message}</Text><Pressable accessibilityLabel="Dismiss message" onPress={()=>{setError('');setMessage('')}}><Text style={{color:c.ink,padding:8,fontSize:18}}>×</Text></Pressable></View>}
    <View style={{flex:1,flexDirection:'row',backgroundColor:c.bg}}>
      {tab==='work'&&(tablet?<><View style={{width:360,borderRightWidth:1,borderColor:c.line}}>{jobList}</View><View style={{flex:1}}>{job?<JobDetail key={job.id} {...{job,user,shop,board,call,run,busy,writable:writesEnabled,revision}} addPracticePhoto={practice?.addPhoto} onBack={()=>setSelected(null)}/>:<Empty title="Choose a job" detail="Select a unit to see its work, labor, photos and parts."/>}</View></>:job?<JobDetail key={job.id} {...{job,user,shop,board,call,run,busy,writable:writesEnabled,revision}} addPracticePhoto={practice?.addPhoto} onBack={()=>setSelected(null)}/>:jobList)}
      {tab==='parts'&&(manager?<View style={s.fill}><PartsDesk desk={desk} run={run} busy={busy} writable={writesEnabled}/></View>:<ScrollView contentContainerStyle={s.page}><Text style={s.h1}>My parts</Text><Text style={s.body}>Open the job to use a ready part or report the wrong one.</Text>{(shop?.partRequests??[]).filter(p=>p.remainingQuantity>0).map(p=><Card key={p.id}><Tag text={p.reservedQuantity>0?'READY FOR YOUR JOB':'WAITING ON PART'}/><Text style={s.h3}>{p.partNumber}</Text><Text style={s.body}>{p.description} · {p.reservedQuantity} ready · {p.shortageQuantity} awaiting</Text><Button label="Open job" kind="secondary" onPress={()=>openJob(p.repairId)}/></Card>)}{!(shop?.partRequests??[]).some(p=>p.remainingQuantity>0)&&<Empty title="No parts waiting"/>}</ScrollView>)}
      {tab==='alerts'&&<ScrollView contentContainerStyle={s.page}><Text style={s.h1}>Shift alerts</Text><Text style={s.body}>Alerts refresh while this app is open.</Text>{ready.map(p=><Card key={p.id}><Tag text="PART READY"/><Text style={s.h3}>{p.partNumber}</Text><Text style={s.body}>{p.reservedQuantity} ready for your job.</Text><Button label="Open job" kind="secondary" onPress={()=>openJob(p.repairId)}/></Card>)}{waiting.map(item=><Card key={item.id}><Tag text="WAITING ON PART"/><Text style={s.h3}>Unit {item.unit}</Text><Text style={s.body}>{item.issue}</Text><Button label="View request" kind="secondary" onPress={()=>openJob(item.id)}/></Card>)}{!ready.length&&!waiting.length&&<Empty title="You’re caught up" detail="Parts and job alerts will appear here."/>}</ScrollView>}
      {tab==='account'&&<ScrollView contentContainerStyle={s.page}><Text style={s.h1}>My account</Text><Card><Text style={s.h3}>{user.displayName}</Text><Tag text={user.role.toUpperCase()}/><Text style={s.body}>{api.liveMode?'Connected to the staff trial server.':'Practice mode uses sample data on this device.'}</Text><Text style={s.small}>Version 0.1.0 · Android, iPhone and iPad</Text></Card>{api.liveMode&&shop?.activeTimer&&<Text style={s.body}>Labor is still running. Use Done working before signing out.</Text>}<Button label={practice?'Leave practice mode':'Sign out'} kind="secondary" disabled={busy} onPress={()=>void logout()}/><Text style={s.small}>Need access? Ask your shop manager. Accounts and permissions are managed through the dashboard.</Text></ScrollView>}
    </View>
    <SafeAreaView edges={['bottom']} style={styles.bottom}><View style={{flexDirection:'row'}}>{([{key:'work',icon:'▦',label:manager?'Board':'My work'},{key:'parts',icon:'▤',label:manager?'Parts Desk':'My parts'},{key:'alerts',icon:'◉',label:'Alerts'},{key:'account',icon:'●',label:'Account'}] as const).map(item=><Pressable key={item.key} accessibilityRole="tab" accessibilityState={{selected:tab===item.key}} onPress={()=>setTab(item.key)} style={[styles.navItem,tab===item.key&&{backgroundColor:'#e9f0e8'}]}><Text style={{color:tab===item.key?c.green:c.muted,fontSize:21}}>{item.icon}</Text><Text style={{color:tab===item.key?c.green:c.muted,fontSize:11,fontWeight:'700'}}>{item.label}</Text></Pressable>)}</View></SafeAreaView>
  </SafeAreaView>;
}
const styles=StyleSheet.create({
  header:{backgroundColor:c.ink,paddingHorizontal:22,paddingVertical:15,flexDirection:'row',justifyContent:'space-between',alignItems:'center'},headerTitle:{color:'white',fontSize:22,fontWeight:'800',letterSpacing:-.4},headerSub:{color:'#bcd2c4',fontSize:11,marginTop:4},initial:{width:38,height:38,borderRadius:12,backgroundColor:c.gold,alignItems:'center',justifyContent:'center'},
  brandSquare:{alignSelf:'flex-start',backgroundColor:c.ink,padding:5,borderRadius:24},timerCard:{padding:20,borderRadius:17,backgroundColor:c.ink,gap:10},jobCard:{padding:18,borderRadius:16,borderWidth:1,borderColor:c.line,backgroundColor:'white',gap:12},notice:{backgroundColor:'#e6f2e4',paddingHorizontal:16,paddingVertical:8,flexDirection:'row',alignItems:'center',gap:8},bottom:{backgroundColor:'white',borderTopWidth:1,borderColor:c.line},navItem:{flex:1,minHeight:65,alignItems:'center',justifyContent:'center',gap:4,margin:5,borderRadius:12},
});
