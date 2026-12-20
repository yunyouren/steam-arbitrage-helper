import { useEffect,useId,useRef,useState } from "react";
import { ImageOff, Maximize2 } from "lucide-react";
import { type ItemArt, thumbnailSources } from "../utils/itemArt";
import { readThumbnail, saveThumbnail, loadThumbnail, onThumbnail } from "../utils/thumbCache";
import { isTauriRuntime } from "../utils/tauriBridge";

const frame = "relative flex shrink-0 items-center justify-center overflow-hidden rounded-lg border border-slate-800 bg-slate-950/70";

function Placeholder({small=false}: {small?:boolean}) {
  return <span role="img" aria-label="暂无饰品图片" className="flex flex-col items-center justify-center gap-1 p-1 text-slate-500">
    <ImageOff size={small?17:23} aria-hidden="true"/>{!small&&<span className="text-xs">暂无图片</span>}
  </span>;
}

function Thumb({name,appid,url,cache}: {name:string;appid:number;url?:string;cache:boolean}) {
  const key = appid+":"+name;
  const [saved,setSaved] = useState(()=>readThumbnail(key));
  const sources = thumbnailSources(name,appid,url,saved?.url);
  const [index,setIndex] = useState(0);
  const [data,setData] = useState(saved?.data);
  const [fallback,setFallback] = useState(false);
  const frameRef = useRef<HTMLSpanElement>(null);
  const src = sources[index];
  const local = cache && isTauriRuntime();
  useEffect(()=>{
    if (src) return;
    return onThumbnail(key,()=>{
      const next = readThumbnail(key);
      if (!next || (!next.data && next.url===saved?.url)) return;
      setSaved(next);
      setData(next.data);
      setIndex(0);
      setFallback(false);
    });
  },[key,src,saved]);
  useEffect(()=>{
    if (!src || !local || fallback || (data && saved?.fresh && saved.url===src)) return;
    let active=true;
    const observer = new IntersectionObserver(entries=>{
      if (!entries.some(e=>e.isIntersecting)) return;
      observer.disconnect();
      loadThumbnail(src).then(value=>{
        saveThumbnail(key,src,value);
        if(active) setData(value);
      }).catch(()=>{
        if(active) setFallback(true);
      });
    },{rootMargin:"180px"});
    observer.observe(frameRef.current!);
    return ()=>{active=false; observer.disconnect();};
  },[key,src,local,fallback,saved]);
  const image = local && !fallback ? data : !local && index===0 && data && saved?.url===src ? data : src;
  return <span ref={frameRef} className={frame+" h-11 w-14"}>
    {image ? <img src={image} alt="" aria-hidden="true" loading="lazy" decoding="async" referrerPolicy="no-referrer"
      onLoad={()=>{if(image===src)saveThumbnail(key,src);}}
      onError={()=>{
        if (image===data) {setData(undefined);setFallback(true);}
        else {setIndex(i=>i+1);setFallback(false);}
      }} className="max-h-full max-w-full object-contain p-0.5"/> : !src && <Placeholder small/>}
  </span>;
}

export function ItemThumbnail({source,name,appid=730,cache=true}:{source:ItemArt|null;name:string;appid?:number;cache?:boolean}) {
  return <Thumb key={appid+":"+name+":"+source?.thumb} name={name} appid={appid} url={source?.thumb} cache={cache}/>;
}

function Preview({name,source,compact}:{name:string;source:ItemArt;compact:boolean}) {
  const [failed,setFailed]=useState(false);
  const [fullFailed,setFullFailed]=useState(false);
  const [open,setOpen]=useState(false);
  const modal=useRef<HTMLDialogElement>(null);
  const opener=useRef<HTMLButtonElement>(null);
  const id=useId();
  function close() {
    modal.current?.close();
    setOpen(false);
    opener.current?.focus();
  }
  if(failed)return <div className={frame+(compact?" h-20 w-full":" h-28 w-full")}><Placeholder/></div>;
  return <>
    <button type="button" ref={opener} aria-label={"查看 "+name+" 大图"} aria-haspopup="dialog"
      className={frame+(compact?" h-20":" h-32")+" w-full cursor-zoom-in hover:border-sky-600"}
      onClick={()=>{const dialog=modal.current;if(dialog&&!dialog.open){setFullFailed(false);dialog.showModal();setOpen(true);}}}>
      <img src={source.full} alt={name} referrerPolicy="no-referrer"
        decoding="async" onError={()=>setFailed(true)} className="max-h-full max-w-full object-contain p-1.5"/>
      <span aria-hidden="true" className="absolute bottom-2 right-2 flex items-center gap-1 rounded-md bg-slate-950/90 px-2 py-1 text-[11px] text-slate-300">
        <Maximize2 size={12}/>{!compact&&" 查看大图"}
      </span>
    </button>
    <dialog ref={modal} aria-labelledby={id}
      onKeyDown={event=>{if(event.key==="Escape"){event.preventDefault();event.stopPropagation();close();}}}
      onCancel={event=>{event.preventDefault();close();}}
      onClose={()=>{setOpen(false);opener.current?.focus();}}
      onClick={event=>{if(event.target===event.currentTarget)close();}}
      className="m-auto max-h-[90vh] w-[min(720px,92vw)] max-w-none overflow-auto rounded-xl border border-slate-700 bg-slate-900 p-4 text-slate-100 backdrop:bg-slate-950/85">
      <div onClick={event=>event.stopPropagation()}>
        <header className="mb-3 flex items-center justify-between gap-3">
          <p id={id} className="break-words text-sm font-semibold">{name}</p>
          <button type="button" onClick={close} className="shrink-0 rounded border border-slate-700 px-3 py-1.5 text-xs">关闭大图</button>
        </header>
        <div className={frame+" min-h-36 w-full"}>
          {open&&(fullFailed?<Placeholder/>:<img
            src={source.full} alt={name} referrerPolicy="no-referrer" decoding="async"
            onError={()=>setFullFailed(true)} className="max-h-[65vh] w-full object-contain p-3"/>)}
        </div>
      </div>
    </dialog>
  </>;
}

export function ItemPicture({name,source,compact=false}:{name:string;source:ItemArt|null;compact?:boolean}) {
  return source?<Preview key={source.full} name={name} source={source} compact={compact}/>:<div className={frame+(compact?" h-20 w-full":" h-28 w-full")}><Placeholder/></div>;
}
