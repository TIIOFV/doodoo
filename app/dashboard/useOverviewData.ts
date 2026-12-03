'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { portalDayKey, serverNowDate, serverNowMs } from '../lib/serverClock';
import { supabase } from '../lib/supabase';
import { usePortalAccess } from './PortalAccessContext';
export interface OverviewProfile {user_id:string;nome:string;cargo:string;setor:string;}
export interface OverviewTask {id:string;titulo:string;status:string;prioridade:string;responsavel:string;atribuido_por:string;usuario_id?:string;data_limite:string;hora_limite:string;created_at:string;}
export interface OverviewNote {id:string;titulo:string;conteudo:string;updated_at:string;}
export interface OverviewEvent {id:string;titulo:string;data:string;hora_inicio:string;hora_fim:string;local?:string;visibilidade:string;setor:string;organizador_id:string;aceitos_por?:string[];}
interface Snapshot {profile:OverviewProfile|null;allowed:string[];tasks:OverviewTask[];notes:OverviewNote[];events:OverviewEvent[];errors:string[];loadedAt:number;}
const empty:Snapshot={profile:null,allowed:[],tasks:[],notes:[],events:[],errors:[],loadedAt:0};
const modules=['tarefas','anotacoes','agenda'] as const;
type Module=typeof modules[number];
const labels:Record<Module,string>={tarefas:'tarefas',anotacoes:'anotações',agenda:'agenda'};

export function useOverviewData(){
  const {profile,allowed}=usePortalAccess();
  const accessKey=JSON.stringify([profile.user_id,profile.nome,profile.setor,profile.cargo,...allowed]);
  const [data,setData]=useState<Snapshot>(empty);
  const [loading,setLoading]=useState(true),[refreshing,setRefreshing]=useState(false);
  const snapshot=useRef(empty), freshness=useRef<Partial<Record<Module,number>>>({});
  const previousAccess=useRef(accessKey), refreshRef=useRef<()=>void>(()=>{});
  useEffect(()=>{
    let alive=true,running=false;
    const queued=new Set<Module>(),dirty=new Set<Module>();
    let debounce:ReturnType<typeof setTimeout>;
    if(previousAccess.current!==accessKey){freshness.current={};previousAccess.current=accessKey;}
    const load=async(requested:readonly Module[],force=false)=>{
      const wanted=requested.filter(key=>allowed.includes(key)&&(force||Date.now()-(freshness.current[key]||0)>180_000));
      if(!wanted.length){if(alive)setLoading(false);return;}
      if(running){if(force)for(const key of wanted)queued.add(key);return;}
      running=true;setRefreshing(true);
      const next:Snapshot={...snapshot.current,profile,allowed,errors:[...snapshot.current.errors],loadedAt:serverNowMs()};
      await Promise.all(wanted.map(async key=>{
        try{
          if(key==='tarefas'){
            const {data:rows,error}=await supabase.from('doodoo_tarefas').select('id,titulo,status,prioridade,responsavel,atribuido_por,usuario_id,data_limite,hora_limite,created_at').eq('setor',profile.setor);
            if(error)throw error;
            next.tasks=(rows||[]).filter(t=>t.responsavel===profile.nome||(t.usuario_id?t.usuario_id===profile.user_id:t.atribuido_por===profile.nome));
          }else if(key==='anotacoes'){
            const {data:rows,error}=await supabase.from('doodoo_notas').select('id,titulo,conteudo,updated_at').eq('usuario_id',profile.user_id).order('updated_at',{ascending:false}).limit(3);
            if(error)throw error;next.notes=rows||[];
          }else{
            const {data:rows,error}=await supabase.from('doodoo_agenda').select('id,titulo,data,hora_inicio,hora_fim,local,visibilidade,setor,organizador_id,aceitos_por').gte('data',portalDayKey(serverNowDate())).order('data',{ascending:true});
            if(error)throw error;next.events=(rows||[]).filter(e=>e.organizador_id===profile.user_id||e.visibilidade==='geral'||e.visibilidade==='setor'&&e.setor===profile.setor||e.aceitos_por?.includes(profile.nome));
          }
          if(alive)freshness.current[key]=Date.now();
          next.errors=next.errors.filter(label=>label!==labels[key]);
        }catch{if(!next.errors.includes(labels[key]))next.errors.push(labels[key]);}
      }));
      running=false;
      if(!alive)return;
      snapshot.current=next;setData(next);setLoading(false);setRefreshing(false);
      if(queued.size){const pending=[...queued];queued.clear();void load(pending,true);}
    };
    const schedule=(key:Module)=>{
      dirty.add(key);clearTimeout(debounce);
      debounce=setTimeout(()=>{const keys=[...dirty];dirty.clear();void load(keys,true);},250);
    };
    refreshRef.current=()=>{void load(modules,true);};void load(modules,true);
    const channel=supabase.channel('overview:'+crypto.randomUUID());
    for(const key of modules)if(allowed.includes(key))channel.on('postgres_changes',{event:'*',schema:'public',table:key==='tarefas'?'doodoo_tarefas':key==='anotacoes'?'doodoo_notas':'doodoo_agenda'},()=>schedule(key));
    channel.subscribe();
    const visible=()=>{if(document.visibilityState==='visible')void load(modules);};
    const online=()=>{if(document.visibilityState==='visible')void load(modules,true);};
    document.addEventListener('visibilitychange',visible);window.addEventListener('online',online);window.addEventListener('focus',visible);
    return()=>{alive=false;clearTimeout(debounce);refreshRef.current=()=>{};void supabase.removeChannel(channel);document.removeEventListener('visibilitychange',visible);window.removeEventListener('online',online);window.removeEventListener('focus',visible);};
  },[accessKey,profile,allowed]);
  const refresh=useCallback(()=>refreshRef.current(),[]);
  return {data:{...data,profile,allowed,tasks:allowed.includes('tarefas')?data.tasks:[],notes:allowed.includes('anotacoes')?data.notes:[],events:allowed.includes('agenda')?data.events:[]},loading,refreshing,refresh};
}
