/* Youth of Tayitu admin enhancements — loaded after the core dashboard */
(() => {
  const h = (v) => escapeHtml(v ?? '');
  const isOwner = () => currentUser?.email?.toLowerCase() === 'aradaw01youthcenter@gmail.com';
  const saveLog = (action, type, label, details={}) => logActivity(action,type,label,details);
  const download = (name, content, type='application/json') => {
    const blob=new Blob([content],{type}),url=URL.createObjectURL(blob),a=document.createElement('a');
    a.href=url;a.download=name;document.body.appendChild(a);a.click();a.remove();URL.revokeObjectURL(url);
  };
  const csv = (name, rows) => download(name,rows.map(r=>r.map(v=>'"'+String(v??'').replace(/"/g,'""')+'"').join(',')).join('\r\n'),'text/csv;charset=utf-8');

  // Activity history: searchable, filterable and exportable. RLS keeps this owner-only.
  let activityRows=[];
  loadActivityLogs = async function(){
    if(!isOwner())return;
    $('activityStatus').textContent='Loading activity…';
    const {data,error}=await client.from('admin_activity_logs').select('actor_email,action,target_type,target_label,details,created_at').order('created_at',{ascending:false}).limit(500);
    if(error){$('activityStatus').textContent='Could not load activity: '+error.message;$('activityList').innerHTML='';return}
    activityRows=data||[];
    const actions=[...new Set(activityRows.map(x=>x.action))].sort();
    $('activityActionFilter').innerHTML='<option value="all">All actions</option>'+actions.map(x=>'<option value="'+h(x)+'">'+h(x)+'</option>').join('');
    renderActivity();
  };
  function renderActivity(){
    const q=($('activitySearch').value||'').toLowerCase(),action=$('activityActionFilter').value;
    const rows=activityRows.filter(x=>(action==='all'||x.action===action)&&[x.actor_email,x.action,x.target_type,x.target_label,JSON.stringify(x.details||{})].join(' ').toLowerCase().includes(q));
    const today=new Date();today.setHours(0,0,0,0);
    const todayCount=activityRows.filter(x=>new Date(x.created_at)>=today).length;
    const adminCount=new Set(activityRows.map(x=>x.actor_email).filter(Boolean)).size;
    $('activitySummary').innerHTML='<div class="activity-summary-card"><span class="activity-summary-icon">▤</span><div><small>Recorded actions</small><strong>'+activityRows.length+'</strong></div></div><div class="activity-summary-card"><span class="activity-summary-icon">◷</span><div><small>Today</small><strong>'+todayCount+'</strong></div></div><div class="activity-summary-card"><span class="activity-summary-icon">◎</span><div><small>Administrators</small><strong>'+adminCount+'</strong></div></div>';
    $('activityStatus').textContent='Showing '+rows.length+' of '+activityRows.length+' recorded actions · Latest 500 entries';
    const describe=x=>{
      const type=(x.target_type||'').toLowerCase(),actionText=(x.action||'').toLowerCase();
      const access=/admin|login|password|access|invite|role|profile/.test(actionText+' '+type);
      const media=/media|image|photo|gallery|upload|delete/.test(actionText+' '+type);
      const content=/post|content|page|website|campaign|publish|restore|backup/.test(actionText+' '+type);
      return {kind:access?'access':media?'media':content?'content':'',icon:access?'♙':media?'▧':content?'✎':'•',label:x.target_type||'Website'};
    };
    $('activityList').innerHTML=rows.map(x=>{
      const d=describe(x),date=new Date(x.created_at),when=date.toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'});
      const target=[x.target_type,x.target_label].filter(Boolean).join(' · ');
      const detail=x.details&&Object.keys(x.details).length?'<div class="activity-entry-details">'+h(Object.entries(x.details).map(([k,v])=>k.replace(/_/g,' ')+': '+(typeof v==='string'?v:JSON.stringify(v))).join(' · '))+'</div>':'';
      return '<article class="activity-entry"><span class="activity-entry-icon '+(d.kind?'is-'+d.kind:'')+'" aria-hidden="true">'+d.icon+'</span><div class="activity-entry-main"><div class="activity-entry-title">'+h(x.action||'Activity recorded')+'</div>'+(target?'<div class="activity-entry-target">'+h(target)+'</div>':'')+'<div class="activity-entry-meta"><span>♙ '+h(x.actor_email||'Unknown administrator')+'</span><span>◷ '+h(when)+'</span></div>'+detail+'</div><span class="activity-type-pill">'+h(d.label)+'</span></article>';
    }).join('')||'<div class="activity-empty"><strong>No matching activity</strong><span>Try another search term or choose a different action type.</span></div>';
  }
  $('activitySearch')?.addEventListener('input',renderActivity);
  $('activityActionFilter')?.addEventListener('change',renderActivity);
  $('exportActivity')?.addEventListener('click',()=>csv('youth-of-tayitu-admin-activity.csv',[
    ['Time','Admin','Action','Target type','Target','Details'],
    ...activityRows.map(x=>[x.created_at,x.actor_email,x.action,x.target_type,x.target_label,JSON.stringify(x.details||{})])
  ]));
  const oldRefresh=$('refreshActivity');if(oldRefresh){const fresh=oldRefresh.cloneNode(true);oldRefresh.replaceWith(fresh);fresh.addEventListener('click',()=>loadActivityLogs())}

  // Better post preview and revision restore.
  function previewPost(p){
    if(!p)return;
    const imgs=Array.isArray(p.images)?p.images:[],cover=p.cover_image||imgs[0];
    $('previewTitle').textContent=p.title||'Post preview';
    $('previewContent').innerHTML=(cover?'<img src="'+h(cover)+'" alt="" style="width:100%;max-height:280px;object-fit:cover;border-radius:12px;margin:12px 0">':'')+
      '<div class="post-chip">'+h(p.category||'')+'</div><p class="muted">'+h(p.excerpt||'')+'</p><div class="preview-copy">'+h(p.content||'')+'</div>'+
      (imgs.length>1?'<div class="gallery">'+imgs.slice(1).map(u=>'<img class="thumb" src="'+h(u)+'" alt="">').join('')+'</div>':'');
    $('previewModal').classList.add('open');
  }
  async function showHistory(id){
    $('revisionList').textContent='Loading revisions…';$('revisionModal').classList.add('open');
    const {data,error}=await client.from('post_revisions').select('id,actor_email,revision_action,snapshot,created_at').eq('post_id',id).order('created_at',{ascending:false}).limit(40);
    if(error){$('revisionList').textContent='Could not load revisions: '+error.message;return}
    $('revisionList').innerHTML=(data||[]).map(r=>'<div class="post"><strong>'+h(r.snapshot?.title||'Deleted post')+'</strong><span class="status">'+h(r.revision_action)+' · '+new Date(r.created_at).toLocaleString()+' · '+h(r.actor_email||'Admin')+'</span><p class="muted">'+h(String(r.snapshot?.excerpt||r.snapshot?.content||'').slice(0,180))+'</p><button type="button" data-revision-restore="'+r.id+'">Restore this version</button></div>').join('')||'<div class="empty-state">No earlier versions are available.</div>';
    $('revisionList').querySelectorAll('[data-revision-restore]').forEach(btn=>btn.onclick=async()=>{
      const r=data.find(x=>x.id===btn.dataset.revisionRestore),s=r?.snapshot;if(!s)return;
      if(!confirm('Restore this saved version? The current version will be retained in history.'))return;
      const keys=['title','slug','excerpt','content','cover_image','status','published_at','category','images','social_url','social_platform'];
      const payload=Object.fromEntries(keys.filter(k=>k in s).map(k=>[k,s[k]]));
      payload.id=id;payload.updated_at=new Date().toISOString();
      const {error}=await client.from('posts').upsert(payload,{onConflict:'id'});
      if(error){message('Restore failed: '+error.message);return}
      await saveLog('Restored post revision','post',s.title||id,{revision_id:r.id});
      message('Previous version restored.');$('revisionModal').classList.remove('open');await loadPosts();
    });
  }
  $('closePreview')?.addEventListener('click',()=>$('previewModal').classList.remove('open'));
  $('closeRevision')?.addEventListener('click',()=>$('revisionModal').classList.remove('open'));
  ['previewModal','revisionModal'].forEach(id=>$(id)?.addEventListener('click',e=>{if(e.target===$(id))$(id).classList.remove('open')}));
  const baseRenderPosts=renderPosts;
  renderPosts=function(){
    baseRenderPosts();
    $('postGrid').querySelectorAll('.post-card').forEach(card=>{
      const id=card.querySelector('[data-edit]')?.dataset.edit;if(!id)return;
      const p=allPosts.find(x=>x.id===id);if(!p)return;
      const actions=card.querySelector('.post-card-actions');
      if(!actions)return;
      const preview=document.createElement('button');preview.type='button';preview.className='secondary';preview.textContent='Preview';preview.onclick=()=>previewPost(p);
      const history=document.createElement('button');history.type='button';history.className='secondary';history.textContent='History';history.onclick=()=>showHistory(id);
      actions.prepend(history);actions.prepend(preview);
      const oldPreview=actions.querySelector('a[data-preview]');if(oldPreview)oldPreview.remove();
    });
  };

  // Homepage photo groups: independent collapse controls plus page-wide actions.
  function setupPhotoGroupControls(){
    const page=$('page-photos'),manager=$('visualManager');if(!page||!manager||manager.dataset.collapseReady)return;
    manager.dataset.collapseReady='true';
    const toolbar=document.createElement('div');toolbar.className='photo-group-toolbar';
    toolbar.innerHTML='<div><strong>Section visibility</strong><span>Open only the image groups you are working on.</span></div><div class="photo-group-actions"><button type="button" class="secondary" id="photosExpandAll">Expand all</button><button type="button" class="secondary" id="photosCollapseAll">Collapse all</button></div>';
    manager.insertBefore(toolbar,manager.querySelector('h2'));
    const groups=Array.from(manager.querySelectorAll(':scope > .content-group'));
    groups.forEach((group,index)=>{
      const head=group.querySelector('.content-group-head');if(!head)return;
      const body=document.createElement('div');body.className='content-group-body';
      while(head.nextSibling)body.appendChild(head.nextSibling);
      group.appendChild(body);
      const toggle=document.createElement('button');toggle.type='button';toggle.className='photo-group-toggle secondary';toggle.textContent='Collapse';toggle.setAttribute('aria-expanded','true');
      toggle.addEventListener('click',()=>setPhotoGroup(group,body,toggle,body.hidden));
      head.appendChild(toggle);
      group.dataset.photoGroup=String(index);
    });
    function setPhotoGroup(group,body,toggle,expanded){
      body.hidden=!expanded;toggle.textContent=expanded?'Collapse':'Expand';toggle.setAttribute('aria-expanded',String(expanded));group.classList.toggle('is-collapsed',!expanded);
    }
    $('photosExpandAll').onclick=()=>groups.forEach(g=>{const b=g.querySelector('.content-group-body'),t=g.querySelector('.photo-group-toggle');setPhotoGroup(g,b,t,true)});
    $('photosCollapseAll').onclick=()=>groups.forEach(g=>{const b=g.querySelector('.content-group-body'),t=g.querySelector('.photo-group-toggle');setPhotoGroup(g,b,t,false)});
  }
  setupPhotoGroupControls();

  // Media library. Prevent deleting any asset referenced by a post or homepage settings.
  async function loadMedia(){
    $('mediaStatus').textContent='Loading media library…';const files=[];
    async function walk(prefix='',depth=0){
      if(depth>4)return;
      const {data,error}=await client.storage.from('post-images').list(prefix,{limit:100,sortBy:{column:'name',order:'asc'}});
      if(error)throw error;
      for(const item of data||[]){const path=prefix?prefix+'/'+item.name:item.name;if(item.id===null)await walk(path,depth+1);else files.push({path,name:item.name})}
    }
    try{await walk();window.ytMediaFiles=files;mediaPage=1;renderMedia();$('mediaStatus').textContent=files.length+' image file(s) available.'}
    catch(e){$('mediaStatus').textContent='Could not load media: '+e.message}
  }
  let mediaPage=1;
  const mediaPageSize=8;
  function renderMedia(){
    const q=($('mediaSearch').value||'').toLowerCase(),files=(window.ytMediaFiles||[]).filter(x=>x.path.toLowerCase().includes(q));
    const pageCount=Math.max(1,Math.ceil(files.length/mediaPageSize));
    mediaPage=Math.min(Math.max(1,mediaPage),pageCount);
    const visible=files.slice((mediaPage-1)*mediaPageSize,mediaPage*mediaPageSize);
    $('mediaGrid').innerHTML=visible.map(f=>{const url=client.storage.from('post-images').getPublicUrl(f.path).data.publicUrl;return '<article class="media-item"><img loading="lazy" src="'+h(url)+'" alt="'+h(f.name)+'"><div class="media-meta">'+h(f.path)+'</div><button type="button" class="danger" data-media-delete="'+h(f.path)+'">Delete image</button></article>'}).join('')||'<div class="empty-state">No images found.</div>';
    let pager=$('mediaPagination');
    if(!pager){pager=document.createElement('nav');pager.id='mediaPagination';pager.className='media-pagination';pager.setAttribute('aria-label','Media library pages');$('mediaGrid').after(pager)}
    pager.innerHTML=files.length?'<span class="media-page-summary">Showing '+((mediaPage-1)*mediaPageSize+1)+'–'+Math.min(mediaPage*mediaPageSize,files.length)+' of '+files.length+' images</span><div class="media-page-controls"><button type="button" class="secondary" data-media-page="prev" '+(mediaPage===1?'disabled':'')+'>← Previous</button>'+Array.from({length:pageCount},(_,i)=>'<button type="button" data-media-page="'+(i+1)+'" class="'+(mediaPage===i+1?'active':'secondary')+'" aria-current="'+(mediaPage===i+1?'page':'false')+'">'+(i+1)+'</button>').join('')+'<button type="button" class="secondary" data-media-page="next" '+(mediaPage===pageCount?'disabled':'')+'>Next →</button></div>':'';
    pager.querySelectorAll('[data-media-page]').forEach(btn=>btn.onclick=()=>{const target=btn.dataset.mediaPage;mediaPage=target==='prev'?mediaPage-1:target==='next'?mediaPage+1:Number(target);renderMedia();$('page-media').scrollIntoView({behavior:'smooth',block:'start'})});
    $('mediaGrid').querySelectorAll('[data-media-delete]').forEach(btn=>btn.onclick=async()=>{
      const path=btn.dataset.mediaDelete,url=client.storage.from('post-images').getPublicUrl(path).data.publicUrl;
      const [posts,site]=await Promise.all([client.from('posts').select('images,cover_image'),client.from('site_content').select('content').eq('section_key','homepage').maybeSingle()]);
      const inPost=(posts.data||[]).some(p=>p.cover_image===url||(Array.isArray(p.images)&&p.images.includes(url)));
      const inSite=JSON.stringify(site.data?.content||{}).includes(url);
      if(inPost||inSite){alert('This image is currently used by a post or homepage section. Replace it there before deleting.');return}
      if(!confirm('Permanently delete '+path+'?'))return;
      const {error}=await client.storage.from('post-images').remove([path]);if(error){message('Could not delete image: '+error.message);return}
      await saveLog('Deleted media file','media',path);message('Image deleted.');await loadMedia();
    });
  }
  $('mediaSearch')?.addEventListener('input',()=>{mediaPage=1;renderMedia()});
  $('refreshMedia')?.addEventListener('click',loadMedia);
  $('mediaUpload')?.addEventListener('change',async e=>{
    const files=Array.from(e.target.files||[]);if(!files.length)return;
    try{
      for(const file of files){
        if(!['image/jpeg','image/png','image/webp','image/gif'].includes(file.type)||file.size>10*1024*1024)throw new Error('Use JPG, PNG, WebP or GIF images up to 10 MB each.');
        const optimized=await optimizeImageFile(file,1600,0.80);
        const ext=optimized.type==='image/webp'?'webp':(optimized.name.split('.').pop()||'jpg').toLowerCase().replace(/[^a-z0-9]/g,'')||'jpg';
        const path='library/'+Date.now()+'-'+Math.random().toString(36).slice(2,8)+'.'+ext;
        const {error}=await client.storage.from('post-images').upload(path,optimized,{upsert:false,contentType:optimized.type,cacheControl:'31536000'});if(error)throw error;
        await saveLog('Uploaded media file','media',path);
      }
      e.target.value='';message(files.length+' image(s) uploaded.');await loadMedia();
    }catch(err){message('Upload failed: '+err.message)}
  });

  // Full backup includes database content plus binary objects from the public image bucket.
  async function listAllMedia(){
    const files=[];
    async function walk(prefix='',depth=0){
      if(depth>4)return;
      const {data,error}=await client.storage.from('post-images').list(prefix,{limit:100,sortBy:{column:'name',order:'asc'}});
      if(error)throw error;
      for(const item of data||[]){const path=prefix?prefix+'/'+item.name:item.name;if(item.id===null)await walk(path,depth+1);else files.push(path)}
    }
    await walk();return files;
  }
  const contentTypeFor=path=>({jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp',gif:'image/gif',svg:'image/svg+xml'}[(path.split('.').pop()||'').toLowerCase()]||'application/octet-stream');
  $('downloadBackup')?.addEventListener('click',async()=>{
    if(!isOwner()){message('Only the super admin can create backups.');return}
    if(!window.JSZip){$('backupStatus').textContent='Backup library did not load. Refresh the page and try again.';return}
    $('backupStatus').textContent='Collecting website content…';
    const [posts,site]=await Promise.all([client.from('posts').select('*').order('created_at',{ascending:true}),client.from('site_content').select('*')]);
    if(posts.error||site.error){$('backupStatus').textContent='Backup failed: '+(posts.error||site.error).message;return}
    const backup={format:'youth-of-tayitu-backup',version:2,created_at:new Date().toISOString(),posts:posts.data||[],site_content:site.data||[]};
    const zip=new JSZip();zip.file('content.json',JSON.stringify(backup,null,2));
    try{
      const paths=await listAllMedia();
      for(let i=0;i<paths.length;i++){
        $('backupStatus').textContent='Backing up images '+(i+1)+' of '+paths.length+'…';
        const {data,error}=await client.storage.from('post-images').download(paths[i]);
        if(error)throw error;
        zip.file('media/'+paths[i],data);
      }
      $('backupStatus').textContent='Building backup archive…';
      const blob=await zip.generateAsync({type:'blob',compression:'DEFLATE',compressionOptions:{level:5}});
      download('youth-of-tayitu-full-backup-'+new Date().toISOString().slice(0,10)+'.zip',blob,'application/zip');
      await saveLog('Downloaded full website backup','backup','Posts, homepage settings and media',{posts:backup.posts.length,media_files:paths.length});
      $('backupStatus').textContent='Complete backup downloaded: '+backup.posts.length+' posts and '+paths.length+' image files.';
    }catch(err){$('backupStatus').textContent='Backup failed: '+err.message}
  });
  $('restoreBackup')?.addEventListener('click',async()=>{
    if(!isOwner()){message('Only the super admin can restore backups.');return}
    const file=$('backupFile').files?.[0];if(!file){message('Choose a ZIP or JSON backup file first.');return}
    let backup,zip=null,mediaEntries=[];
    try{
      if(file.name.toLowerCase().endsWith('.zip')){
        if(!window.JSZip)throw new Error('Backup library did not load. Refresh the page and try again.');
        zip=await JSZip.loadAsync(file);
        const contentFile=zip.file('content.json');if(!contentFile)throw new Error('ZIP does not contain content.json.');
        backup=JSON.parse(await contentFile.async('string'));
        mediaEntries=Object.entries(zip.files).filter(([name,entry])=>name.startsWith('media/')&&!entry.dir);
      }else backup=JSON.parse(await file.text());
    }catch(err){message('Could not read backup: '+err.message);return}
    if(backup?.format!=='youth-of-tayitu-backup'||!Array.isArray(backup.posts)||!Array.isArray(backup.site_content)){message('Unsupported backup file.');return}
    if(!confirm('Restore '+backup.posts.length+' posts, '+backup.site_content.length+' homepage records and '+mediaEntries.length+' image files? Matching records/files will be updated; other current content will not be deleted.'))return;
    $('backupStatus').textContent='Restoring content…';
    if(backup.posts.length){const {error}=await client.from('posts').upsert(backup.posts,{onConflict:'id'});if(error){$('backupStatus').textContent='Posts restore failed: '+error.message;return}}
    if(backup.site_content.length){const {error}=await client.from('site_content').upsert(backup.site_content,{onConflict:'section_key'});if(error){$('backupStatus').textContent='Homepage restore failed: '+error.message;return}}
    for(let i=0;i<mediaEntries.length;i++){
      const [entryName,entry]=mediaEntries[i],path=entryName.slice('media/'.length);
      $('backupStatus').textContent='Restoring images '+(i+1)+' of '+mediaEntries.length+'…';
      const blob=await entry.async('blob');
      const {error}=await client.storage.from('post-images').upload(path,blob,{upsert:true,contentType:contentTypeFor(path)});
      if(error){$('backupStatus').textContent='Image restore failed for '+path+': '+error.message;return}
    }
    await saveLog('Restored website backup','backup','Posts, homepage settings and media',{post_count:backup.posts.length,site_content_count:backup.site_content.length,media_files:mediaEntries.length});
    $('backupStatus').textContent='Backup restored: '+backup.posts.length+' posts and '+mediaEntries.length+' image files.';await loadPosts();
  });

  // Privacy-friendly aggregate page-view reporting (no cookies, IP or user-agent stored).
  async function loadVisitors(){
    if(!isOwner())return;
    const {data,error}=await client.from('site_page_views').select('page_path,referrer_host,created_at').gte('created_at',new Date(Date.now()-30*86400000).toISOString()).limit(5000);
    if(error){$('visitorAnalytics').textContent='Analytics unavailable: '+error.message;return}
    const rows=data||[],counts={},sources={};rows.forEach(x=>{counts[x.page_path]=(counts[x.page_path]||0)+1;const source=x.referrer_host||'Direct / unknown';sources[source]=(sources[source]||0)+1});
    $('visitorAnalytics').innerHTML='<div class="analytics-kpi"><strong>'+rows.length+'</strong><span>Page views · last 30 days</span></div><div class="analytics-kpi"><strong>'+new Set(rows.map(x=>x.page_path)).size+'</strong><span>Pages visited</span></div>';
    const max=Math.max(1,...Object.values(counts));
    $('topPages').innerHTML=Object.entries(counts).sort((a,b)=>b[1]-a[1]).slice(0,6).map(([path,n])=>'<div class="category-row"><span>'+h(path)+'</span><strong>'+n+'</strong><div class="category-track"><div class="category-fill" style="width:'+n/max*100+'%"></div></div></div>').join('')||'<span class="muted">No visitor data recorded yet.</span>';
    const sourceMax=Math.max(1,...Object.values(sources));
    $('topReferrers').innerHTML=Object.entries(sources).sort((a,b)=>b[1]-a[1]).slice(0,6).map(([source,n])=>'<div class="category-row"><span>'+h(source)+'</span><strong>'+n+'</strong><div class="category-track"><div class="category-fill" style="width:'+n/sourceMax*100+'%"></div></div></div>').join('')||'<span class="muted">No referral data yet.</span>';
  }
  const baseLoadPosts=loadPosts;
  loadPosts=async function(){await baseLoadPosts();if(isOwner())await loadVisitors()};
  const baseShowPage=showPage;
  showPage=function(page){if((page==='activity'||page==='backups'||page==='storage')&&!isOwner()){message('This section is available only to the super admin.');return}baseShowPage(page);if(page==='media')loadMedia();if(page==='storage'&&isOwner())loadStorageOverview();if(page==='backups'&&isOwner())$('backupStatus').textContent=''};
  // Attach scheduling field behavior; save handler is extended by the inline form patch.
  $('status')?.addEventListener('change',()=>{const scheduled=$('status').value==='scheduled';$('scheduleField').classList.toggle('hidden',!scheduled);$('scheduledAt').required=scheduled});
  $('reset')?.addEventListener('click',()=>{$('scheduleField').classList.add('hidden');$('scheduledAt').required=false});
  const baseEditPost=editPost;
  editPost=function(p){baseEditPost(p);$('scheduledAt').value=p?.status==='scheduled'&&p.published_at?new Date(new Date(p.published_at).getTime()-new Date(p.published_at).getTimezoneOffset()*60000).toISOString().slice(0,16):'';$('scheduleField').classList.toggle('hidden',p?.status!=='scheduled');$('scheduledAt').required=p?.status==='scheduled'};
  // Re-run enhanced data loading after the deferred script attaches, including returning sessions.
  if(currentUser)loadPosts();else client.auth.getSession().then(({data})=>{if(data?.session?.user){currentUser=data.session.user;loadPosts()}});
  if(currentUser)loadPosts();else client.auth.getSession().then(({data})=>{if(data?.session?.user){currentUser=data.session.user;loadPosts()}});

  // Storage overview: read-only inventory across the four configured buckets.
  const storageBuckets=[
    {name:'post-images',label:'Website images',access:'Public',description:'Post photos, homepage imagery and reusable media.'},
    {name:'library-covers',label:'Library covers',access:'Public',description:'Optimized book cover thumbnails.'},
    {name:'library-files',label:'Library books',access:'Private',description:'Private PDF and EPUB files served through signed access.'},
    {name:'social-media-staging',label:'Social media staging',access:'Private',description:'Temporary campaign assets before publishing.'}
  ];
  const formatBytes=bytes=>{
    if(!Number.isFinite(bytes)||bytes<=0)return '0 B';
    const units=['B','KB','MB','GB','TB'],i=Math.min(Math.floor(Math.log(bytes)/Math.log(1024)),units.length-1);
    return (bytes/Math.pow(1024,i)).toFixed(i===0?0:2)+' '+units[i];
  };
  async function scanStorageBucket(bucket){
    const files=[];
    async function walk(prefix='',depth=0){
      if(depth>8)throw new Error('Folder nesting limit reached in '+bucket.name+'.');
      let offset=0;
      while(true){
        const {data,error}=await client.storage.from(bucket.name).list(prefix,{limit:100,offset,sortBy:{column:'name',order:'asc'}});
        if(error)throw error;
        const items=data||[];
        for(const item of items){
          const path=prefix?prefix+'/'+item.name:item.name;
          if(item.id===null)await walk(path,depth+1);
          else files.push({path,name:item.name,size:Number(item.metadata?.size)||0,updated:item.updated_at||item.created_at||null});
        }
        if(items.length<100)break;
        offset+=items.length;
      }
    }
    await walk();
    return {bucket:bucket.name,label:bucket.label,access:bucket.access,description:bucket.description,files:files.length,bytes:files.reduce((sum,f)=>sum+f.size,0),items:files};
  }
  function renderStorageOverview(reports){
    const totalFiles=reports.reduce((n,b)=>n+b.files,0),totalBytes=reports.reduce((n,b)=>n+b.bytes,0);
    $('storageOverviewStats').innerHTML='<div class="storage-stat"><span>Total stored files</span><strong>'+totalFiles.toLocaleString()+'</strong></div><div class="storage-stat"><span>Total storage used</span><strong>'+formatBytes(totalBytes)+'</strong></div><div class="storage-stat"><span>Storage buckets</span><strong>'+reports.length+'</strong></div>';
    const largest=reports.flatMap(b=>b.items.map(f=>({...f,bucket:b.label,bucketId:b.bucket}))).sort((a,b)=>b.size-a.size).slice(0,15);
    $('storageBucketGrid').innerHTML=reports.map(b=>{
      const pct=totalBytes?Math.max(0.5,b.bytes/totalBytes*100):0;
      return '<article class="storage-bucket-card"><div class="storage-bucket-card-head"><h3>'+h(b.label)+'</h3><span class="storage-access-pill '+(b.access==='Private'?'private':'')+'">'+h(b.access)+'</span></div><p class="muted">'+h(b.description)+'</p><div class="storage-bucket-metrics"><div><strong>'+b.files.toLocaleString()+'</strong><small>FILES</small></div><div><strong>'+formatBytes(b.bytes)+'</strong><small>USED</small></div></div><div class="storage-usage-track" aria-label="'+h(b.label)+' share of total storage"><div class="storage-usage-fill" style="width:'+pct+'%"></div></div></article>';
    }).join('');
    $('storageLargestList').innerHTML=largest.length?largest.map(f=>'<div class="storage-largest-row"><div class="storage-largest-path">'+h(f.path)+'</div><span class="storage-largest-bucket">'+h(f.bucket)+'</span><strong class="storage-largest-size">'+formatBytes(f.size)+'</strong></div>').join(''):'<span class="muted">No files found in the configured buckets.</span>';
    $('storageReportTime').textContent='Scanned '+new Date().toLocaleString();
    $('storageOverviewStatus').textContent='Read-only scan complete. No files were uploaded, moved or deleted.';
  }
  async function loadStorageOverview(){
    if(!isOwner()){message('Only the super admin can view storage usage.');return}
    $('storageOverviewStatus').textContent='Scanning storage buckets…';
    $('storageBucketGrid').innerHTML='<div class="empty-state">Scanning configured buckets…</div>';
    try{
      const reports=[];
      for(const bucket of storageBuckets)reports.push(await scanStorageBucket(bucket));
      renderStorageOverview(reports);
      window.ytStorageOverview=reports.map(({items,...summary})=>summary);
    }catch(error){
      $('storageOverviewStatus').textContent='Storage scan could not finish: '+(error?.message||String(error))+'. Check that this administrator can list the configured storage buckets.';
      $('storageBucketGrid').innerHTML='<div class="empty-state">Storage report unavailable. No storage changes were made.</div>';
    }
  }
  $('refreshStorageOverview')?.addEventListener('click',loadStorageOverview);
})();

/* Telegram bot control panel — connects to the existing Supabase-backed system. */
(() => {
  if (document.querySelector('[data-page="telegram"]')) return;
  const endpoint = "https://vroxuvzbnzfelyndchyl.supabase.co/functions/v1/youth-telegram-bot";
  const publicKey = "sb_publishable_EAh6WbHkV-FRnSx6SjRUgw_ev0JMnZH";
  const sidebar = document.querySelector(".dash-sidebar");
  const main = document.querySelector(".dashboard-main");
  if (!sidebar || !main) return;

  const label = document.createElement("div");
  label.className = "dash-side-label";
  label.textContent = "Connected services";
  const nav = document.createElement("button");
  nav.type = "button";
  nav.className = "dash-nav";
  nav.dataset.page = "telegram";
  nav.innerHTML = '<span class="nav-icon">✈</span> Telegram bot';
  sidebar.insertBefore(label, sidebar.querySelector(".dash-side-note"));
  sidebar.insertBefore(nav, sidebar.querySelector(".dash-side-note"));

  const page = document.createElement("section");
  page.className = "page-view";
  page.id = "page-telegram";
  page.hidden = true;
  page.innerHTML = `
    <div class="dash-welcome"><div><h1>Telegram bot</h1><p>Connect your administrator account and manage the bot connection.</p></div><div class="dash-date">✈ &nbsp; Youth of Tayitu</div></div>
    <div class="yt-telegram-grid">
      <article class="yt-telegram-card">
        <div class="yt-telegram-icon">🔐</div>
        <h2>Link your administrator account</h2>
        <p>Generate a single-use code, then send it to the Youth of Tayitu bot in a private Telegram chat. The code expires after 10 minutes.</p>
        <button type="button" id="ytTelegramGenerate">Generate secure link code</button>
        <div id="ytTelegramCodeWrap" class="yt-telegram-code-wrap" hidden>
          <span class="yt-telegram-label">Your one-time code</span>
          <code id="ytTelegramCode"></code>
          <p id="ytTelegramExpiry" class="yt-telegram-muted"></p>
          <button type="button" class="secondary" id="ytTelegramCopy">Copy code</button>
        </div>
        <p id="ytTelegramLinkStatus" class="yt-telegram-status" role="status">Your website administrator role will be checked whenever you use an admin command.</p>
      </article>
      <article class="yt-telegram-card">
        <div class="yt-telegram-icon">⚙️</div>
        <h2>Bot connection</h2>
        <p>Only the website owner can configure the Telegram webhook. The bot token and webhook secret stay in Supabase Edge Function Secrets.</p>
        <div class="yt-telegram-actions" id="ytTelegramOwnerActions">
          <button type="button" id="ytTelegramConfigure">Configure webhook</button>
          <button type="button" class="secondary" id="ytTelegramRefresh">Check connection</button>
        </div>
        <div id="ytTelegramBotStatus" class="yt-telegram-status" role="status">Connection status has not been checked.</div>
      </article>
    </div>
    <article class="yt-telegram-card yt-telegram-guide">
      <h2>How to use the bot</h2>
      <p><b>Public:</b> /start, /posts, /library, /services and /contact.</p>
      <p><b>Administrators:</b> after linking, use /admin, /overview, /recent and /libraryadmin.</p>
      <p class="yt-telegram-muted">The first release is read-only. Publishing, editing, deleting, campaign actions and broadcasts will require a later phase with confirmation prompts and audit logging.</p>
    </article>`;
  const footer = main.querySelector(".dash-footer");
  main.insertBefore(page, footer || null);

  const style = document.createElement("style");
  style.textContent = `
    #page-telegram{max-width:1150px}
    .yt-telegram-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:18px;margin-bottom:18px}
    .yt-telegram-card{background:#fff;border:1px solid #e5ebf0;border-radius:18px;padding:24px;box-shadow:0 8px 24px #10243a08;min-width:0}
    .yt-telegram-card h2{font-size:19px;color:#13243b;margin:9px 0}
    .yt-telegram-card p{color:#68788d;margin:8px 0 15px}
    .yt-telegram-icon{font-size:26px}
    .yt-telegram-code-wrap{margin-top:17px;padding:16px;border:1px dashed #b8c6d8;border-radius:13px;background:#f7f9fc}
    .yt-telegram-code-wrap code{display:block;font-size:24px;font-weight:800;letter-spacing:2px;overflow-wrap:anywhere;color:#13243b;margin:7px 0}
    .yt-telegram-label{font-size:11px;text-transform:uppercase;letter-spacing:.08em;color:#6b7b90;font-weight:800}
    .yt-telegram-muted{font-size:12px!important;color:#7a8798!important}
    .yt-telegram-status{padding:12px 14px;border-radius:11px;background:#f3f6fa;color:#526176;font-size:13px;margin-top:14px;overflow-wrap:anywhere}
    .yt-telegram-actions{display:flex;gap:9px;flex-wrap:wrap}
    .yt-telegram-guide{margin-bottom:20px}
    @media(max-width:760px){.yt-telegram-grid{grid-template-columns:1fr}.yt-telegram-card{padding:19px}}
  `;
  document.head.appendChild(style);

  async function call(action) {
    const { data, error } = await client.auth.getSession();
    if (error || !data?.session?.access_token) throw new Error("Please sign in to the website dashboard again.");
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "apikey": publicKey,
        "Authorization": "Bearer " + data.session.access_token,
      },
      body: JSON.stringify({ action }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || "The Telegram request could not be completed.");
    return result;
  }
  const linkStatus = document.getElementById("ytTelegramLinkStatus");
  const botStatus = document.getElementById("ytTelegramBotStatus");
  document.getElementById("ytTelegramGenerate").addEventListener("click", async event => {
    const button = event.currentTarget;
    button.disabled = true;
    linkStatus.textContent = "Creating a secure one-time code…";
    try {
      const result = await call("create_link_code");
      document.getElementById("ytTelegramCode").textContent = result.code;
      document.getElementById("ytTelegramExpiry").textContent = "Expires: " + new Date(result.expires_at).toLocaleTimeString();
      document.getElementById("ytTelegramCodeWrap").hidden = false;
      linkStatus.textContent = "Open the bot in Telegram and send: /link " + result.code;
      await logActivity("Generated Telegram pairing code", "telegram", currentUser?.email || "");
    } catch (error) {
      linkStatus.textContent = error.message || "Could not generate a pairing code.";
    } finally { button.disabled = false; }
  });
  document.getElementById("ytTelegramCopy").addEventListener("click", async () => {
    const code = document.getElementById("ytTelegramCode").textContent;
    try {
      await navigator.clipboard.writeText("/link " + code);
      linkStatus.textContent = "Copied. Paste /link " + code + " into your private Telegram chat with the bot.";
    } catch {
      linkStatus.textContent = "Copy this code and send /link " + code + " to the bot in Telegram.";
    }
  });

  const ownerActions = document.getElementById("ytTelegramOwnerActions");
  if (!isSuperAdmin()) ownerActions.hidden = true;
  async function refreshBotStatus() {
    if (!isSuperAdmin()) {
      botStatus.textContent = "The website owner configures the bot connection. You can still link your own administrator account above.";
      return;
    }
    botStatus.textContent = "Checking Telegram connection…";
    try {
      const result = await call("bot_status");
      const webhook = result.webhook || {};
      botStatus.textContent = "Connected as @" + (result.bot?.username || "bot") +
        ". Webhook: " + (webhook.url ? "configured" : "not configured") +
        ". Pending updates: " + (webhook.pending_update_count ?? 0) +
        (webhook.last_error_message ? ". Last Telegram error: " + webhook.last_error_message : "");
    } catch (error) {
      botStatus.textContent = error.message || "Could not check Telegram connection.";
    }
  }
  document.getElementById("ytTelegramConfigure").addEventListener("click", async event => {
    const button = event.currentTarget;
    button.disabled = true;
    botStatus.textContent = "Configuring the Telegram webhook…";
    try {
      await call("configure_webhook");
      botStatus.textContent = "Webhook configured. Checking the bot…";
      await refreshBotStatus();
      await logActivity("Configured Telegram bot webhook", "telegram", "Youth of Tayitu Telegram bot");
    } catch (error) {
      botStatus.textContent = error.message || "Could not configure the webhook.";
    } finally { button.disabled = false; }
  });
  document.getElementById("ytTelegramRefresh").addEventListener("click", refreshBotStatus);

  const previousShowPage = showPage;
  showPage = function(pageName) {
    previousShowPage(pageName);
    if (pageName === "telegram") refreshBotStatus();
  };
  nav.addEventListener("click", () => {
    showPage("telegram");
    document.getElementById("mobileNavBackdrop")?.classList.remove("open");
    document.getElementById("mobileMenuToggle")?.setAttribute("aria-expanded", "false");
  });
})();
