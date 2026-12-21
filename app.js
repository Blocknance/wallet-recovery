/* app.js — Blocknance recovery UI controller. No network calls. */
(function(){
  'use strict';
  var $ = function(id){ return document.getElementById(id); };
  var kit = null, kitAddrs = {}, kitPaths = {};

  /* Offline indicator — honest about whether the device is actually offline. */
  function paintNet(){
    var on = navigator.onLine;
    $('netdot').className = 'dot' + (on ? '' : ' on');
    $('nettext').textContent = on
      ? 'Online — for max safety, go offline (this page still makes no network calls)'
      : 'Offline — safest mode';
  }
  window.addEventListener('online', paintNet);
  window.addEventListener('offline', paintNet);
  paintNet();

  /* Show a link to the OTHER official copy of this app, so each host points at its twin.
     Both copies are byte-identical; recovering on either is equivalent. */
  (function mirror(){
    var el=document.getElementById('mirror'); if(!el) return;
    var host=(location.hostname||'').toLowerCase();
    var GH='https://blocknance.github.io/wallet-recovery/';
    var BN='https://blocknance.com/recover/';
    var other = host.indexOf('github.io')>=0 ? {url:BN,name:'blocknance.com/recover'} : {url:GH,name:'GitHub Pages'};
    // only render when we're on one of the two known hosts (not file:// local use)
    if(host.indexOf('github.io')>=0 || host.indexOf('blocknance.com')>=0){
      el.innerHTML='Also available, identical, at <a href="'+other.url+'" rel="noopener">'+other.name+'</a>.';
    }
  })();

  function show(el,msg,kind){ el.textContent=msg; el.className='msg show '+(kind||''); }
  function hide(el){ el.className='msg'; }

  /* ---- Step 1: load kit ---- */
  var drop=$('drop'), file=$('file');
  drop.addEventListener('click', function(){ file.click(); });
  drop.addEventListener('keydown', function(e){ if(e.key==='Enter'||e.key===' '){ e.preventDefault(); file.click(); }});
  ['dragenter','dragover'].forEach(function(ev){ drop.addEventListener(ev,function(e){ e.preventDefault(); drop.classList.add('hover'); });});
  ['dragleave','drop'].forEach(function(ev){ drop.addEventListener(ev,function(e){ e.preventDefault(); drop.classList.remove('hover'); });});
  drop.addEventListener('drop', function(e){ var f=e.dataTransfer.files[0]; if(f) readFile(f); });
  file.addEventListener('change', function(){ if(file.files[0]) readFile(file.files[0]); });

  function readFile(f){
    $('dropname').textContent = f.name;
    var r = new FileReader();
    r.onload = function(){
      try {
        kit = JSON.parse(r.result);
        if(kit.version !== window.BNRecover.KIT_VERSION)
          throw new Error('This is not a Blocknance "'+window.BNRecover.KIT_VERSION+'" recovery kit.');
        kitAddrs = kit.addresses || {};
        kitPaths = kit.derivationPaths || {};
        $('m-ver').textContent = kit.version;
        $('m-acct').textContent = (kit.account&&kit.account.label)||'Personal';
        $('m-type').textContent = (kit.account&&kit.account.type)||'personal';
        $('m-created').textContent = (kit.createdAt||'').replace('T',' ').replace(/\..+/,'') || 'unknown';
        $('m-kdf').textContent = (kit.kdf&&kit.kdf.algo||'PBKDF2')+' ×'+(kit.kdf&&kit.kdf.iterations||'?');
        $('m-cipher').textContent = (kit.cipher&&kit.cipher.algo)||'AES-256-GCM';
        $('kitinfo').classList.remove('hide');
        show($('kitmsg'),'Kit loaded. Enter your recovery passphrase below.','good');
        $('go').disabled = !$('pass').value;
        $('pass').focus();
      } catch(e){
        kit=null; $('kitinfo').classList.add('hide');
        show($('kitmsg'), e.message || 'That file is not a valid recovery kit.', 'err');
      }
    };
    r.onerror = function(){ show($('kitmsg'),'Could not read that file.','err'); };
    r.readAsText(f);
  }

  /* ---- Step 2: passphrase + decrypt ---- */
  $('show').addEventListener('change', function(){ $('pass').type = this.checked ? 'text':'password'; });
  $('pass').addEventListener('input', function(){ $('go').disabled = !(kit && $('pass').value); });
  $('pass').addEventListener('keydown', function(e){ if(e.key==='Enter' && kit && this.value) recover(); });
  $('go').addEventListener('click', recover);

  async function recover(){
    if(!kit){ show($('decmsg'),'Load your recovery kit first.','err'); return; }
    var pass = $('pass').value;
    $('go').disabled = true; show($('decmsg'),'Decrypting on this device…','');
    var mnemonic;
    try {
      mnemonic = await window.BNRecover.decryptKit(kit, pass);
    } catch(e){
      show($('decmsg'), e.message || 'Could not decrypt.', 'err'); $('go').disabled=false; return;
    }
    if(!window.BNRecover.isValidMnemonic(mnemonic)){
      show($('decmsg'),'Decrypted, but the phrase failed its checksum. The kit may be corrupted.','err');
      $('go').disabled=false; return;
    }
    hide($('decmsg'));
    await renderResult(mnemonic);
    $('result').classList.remove('hide');
    $('result').scrollIntoView({behavior:'smooth',block:'start'});
  }

  /* ---- Step 3: results ---- */
  var LABELS = {
    EVM:'EVM', BTC:'Bitcoin', LTC:'Litecoin', DOGE:'Dogecoin', DGB:'DigiByte',
    BCH:'Bitcoin Cash', SOL:'Solana', STELLAR:'Stellar'
  };
  var PATHLABEL = { EVM:'EVM', BTC:'Bitcoin', LTC:'Litecoin', DOGE:'Dogecoin', DGB:'DigiByte', SOL:'Solana', STELLAR:'Stellar' };

  async function renderResult(mnemonic){
    // phrase
    var words = mnemonic.trim().split(/\s+/);
    var pc = $('phrase'); pc.innerHTML='';
    words.forEach(function(w,i){
      var d=document.createElement('div'); d.className='word';
      d.innerHTML='<i>'+(i+1)+'</i><span>'+w+'</span>'; pc.appendChild(d);
    });

    // re-derive what we can verify offline
    var derived = await window.BNRecover.deriveVerifiable(mnemonic);
    var verifiable = ['EVM','SOL','STELLAR'];
    var anyMismatch=false, anyChecked=false;

    var box=$('addrs'); box.innerHTML='';
    // Show every chain the kit lists, plus verification state for the 3 we can derive.
    var keys = Object.keys(kitAddrs).length ? Object.keys(kitAddrs) : ['EVM'];
    keys.forEach(function(k){
      var stored = kitAddrs[k];
      var row=document.createElement('div'); row.className='addr';
      var right='';
      if(verifiable.indexOf(k)>=0 && derived[k]){
        anyChecked=true;
        var match = stored && stored.toLowerCase()===derived[k].toLowerCase();
        if(!match && stored) anyMismatch=true;
        right = stored
          ? '<span class="pill '+(match?'ok':'no')+'">'+(match?'verified':'MISMATCH')+'</span>'
          : '<span class="pill ok">derived</span>';
      } else {
        right = '<span class="pill na">from kit</span>';
      }
      var val = stored || (derived[k]||'—');
      var path = kitPaths[PATHLABEL[k]] || kitPaths[k] || '';
      row.innerHTML = '<span class="k">'+(LABELS[k]||k)+'</span>'+
        '<span class="v">'+val+(path?'<br><span class="path">'+path+'</span>':'')+'</span>'+right;
      box.appendChild(row);
    });

    var note=$('verifynote');
    if(anyMismatch){
      note.innerHTML='<span class="pill no">Warning</span> A re-derived address does not match the kit. '+
        'Do not use these addresses — the kit may be altered. Contact support.';
    } else if(anyChecked){
      note.innerHTML='<span class="pill ok">Verified</span> Re-derived EVM / Solana / Stellar addresses match the kit. '+
        'Bitcoin-family addresses are shown from the kit and restore with the listed paths in any standard wallet.';
    } else {
      note.textContent='Addresses shown from the kit. Your recovered phrase restores them in any standard wallet using the listed derivation paths.';
    }

    // derivation paths block
    var pb=$('paths'); pb.innerHTML='';
    var allPaths = Object.keys(kitPaths).length ? kitPaths : {
      EVM:"m/44'/60'/0'/0/0", Bitcoin:"m/44'/0'/0'/0/0", Solana:"m/44'/501'/0'/0'", Stellar:"m/44'/148'/0'"
    };
    Object.keys(allPaths).forEach(function(k){
      var d=document.createElement('div'); d.className='path'; d.textContent=k+':  '+allPaths[k]; pb.appendChild(d);
    });
  }

  /* copy / wipe */
  $('copy').addEventListener('click', function(){
    var t = Array.prototype.map.call(document.querySelectorAll('#phrase .word span'),function(s){return s.textContent;}).join(' ');
    navigator.clipboard && navigator.clipboard.writeText(t).then(
      function(){ $('copy').textContent='Copied'; setTimeout(function(){$('copy').textContent='Copy phrase';},1500); },
      function(){ alert('Copy failed — select the words manually.'); }
    );
  });
  $('wipe').addEventListener('click', function(){
    $('phrase').innerHTML=''; $('addrs').innerHTML=''; $('verifynote').textContent='';
    $('result').classList.add('hide'); $('pass').value=''; $('go').disabled=true;
    try{ navigator.clipboard && navigator.clipboard.writeText(''); }catch(e){}
    window.scrollTo({top:0,behavior:'smooth'});
  });
})();
