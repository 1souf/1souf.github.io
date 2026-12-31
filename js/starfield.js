/* =====================================================================
   Starfield background — shared by stats.html and 404.html (both load
   this file right after their <canvas class="star-canvas">).
   Self-contained (wrapped in its own function so nothing here can clash
   with the page script) — safe to tweak or delete without touching
   anything else. Hover your cursor near a star and a line snaps to it.
   ===================================================================== */
(function(){
  const canvas = document.getElementById('starCanvas');
  const ctx = canvas.getContext('2d');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  let width, height, stars = [];
  const mouse = { x: null, y: null };

  // Tuning knobs — safe to change these numbers to adjust the look.
  const STAR_COUNT = 45;
  const CONNECTION_DISTANCE = 150;       // star-to-star line range (px)
  const MOUSE_CONNECTION_DISTANCE = 190; // cursor-to-star line range (px)
  const CONNECTION_DISTANCE_SQ = CONNECTION_DISTANCE * CONNECTION_DISTANCE;
  const MOUSE_CONNECTION_DISTANCE_SQ = MOUSE_CONNECTION_DISTANCE * MOUSE_CONNECTION_DISTANCE;

  function resize(){
    const dpr = window.devicePixelRatio || 1;
    canvas.width = window.innerWidth * dpr;
    canvas.height = window.innerHeight * dpr;
    canvas.style.width = window.innerWidth + 'px';
    canvas.style.height = window.innerHeight + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    width = window.innerWidth;
    height = window.innerHeight;
    createStars();
  }

  function createStars(){
    stars = [];
    for (let i = 0; i < STAR_COUNT; i++){
      const angle = Math.random() * Math.PI * 2;
      const speed = Math.random() * 0.14 + 0.04;
      stars.push({
        x: Math.random() * width,
        y: Math.random() * height,
        radius: Math.random() * 1.1 + 0.35,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        drift: Math.random() * Math.PI * 2,            // gentle wandering
        driftSpeed: Math.random() * 0.0008 + 0.0003,
        alpha: Math.random() * 0.35 + 0.5,              // base brightness
        twinkleSpeed: Math.random() * 0.0015 + 0.0005,  // subtle shimmer
        twinkleOffset: Math.random() * Math.PI * 2
      });
    }
  }

  function drawStars(time){
    for (const star of stars){
      // Skip the drifting motion for people who've asked their OS for
      // reduced motion — the stars just sit still and twinkle stays off.
      if (!reduceMotion){
        star.drift += star.driftSpeed;
        star.x += star.vx + Math.cos(star.drift) * 0.02;
        star.y += star.vy + Math.sin(star.drift) * 0.02;

        if (star.x < -20) star.x = width + 20;
        if (star.x > width + 20) star.x = -20;
        if (star.y < -20) star.y = height + 20;
        if (star.y > height + 20) star.y = -20;
      }

      const twinkle = reduceMotion ? 0 : Math.sin(time * star.twinkleSpeed + star.twinkleOffset) * 0.06;
      const alpha = Math.max(0.35, Math.min(0.9, star.alpha + twinkle));

      ctx.beginPath();
      ctx.arc(star.x, star.y, star.radius, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(220,230,255,${alpha})`;
      ctx.fill();
    }
  }

  // Star-to-star lines. Compared as squared distances first so the far
  // more common "too far apart to connect" case never pays for a sqrt —
  // only the pairs that actually end up connected need the real distance.
  function drawStarConnections(){
    for (let i = 0; i < stars.length; i++){
      const a = stars[i];
      for (let j = i + 1; j < stars.length; j++){
        const b = stars[j];
        const dx = a.x - b.x;
        const dy = a.y - b.y;
        const distSq = dx * dx + dy * dy;
        if (distSq >= CONNECTION_DISTANCE_SQ) continue;

        const d = Math.sqrt(distSq);
        const opacity = Math.pow(1 - d / CONNECTION_DISTANCE, 2) * 0.12;

        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.strokeStyle = `rgba(150,180,255,${opacity})`;
        ctx.lineWidth = 0.5;
        ctx.stroke();
      }
    }
  }

  // Cursor glow + lines to nearby stars. Same squared-distance shortcut.
  function drawMouseConnections(){
    if (mouse.x === null || mouse.y === null) return;

    for (const star of stars){
      const dx = mouse.x - star.x;
      const dy = mouse.y - star.y;
      const distSq = dx * dx + dy * dy;
      if (distSq >= MOUSE_CONNECTION_DISTANCE_SQ) continue;

      const d = Math.sqrt(distSq);
      const strength = Math.pow(1 - d / MOUSE_CONNECTION_DISTANCE, 2);

      ctx.beginPath();
      ctx.arc(star.x, star.y, star.radius + strength * 3, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(190,215,255,${strength * 0.3})`;
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(mouse.x, mouse.y);
      ctx.lineTo(star.x, star.y);
      ctx.strokeStyle = `rgba(170,200,255,${strength * 0.65})`;
      ctx.lineWidth = 0.7 + strength * 0.6;
      ctx.stroke();
    }
  }

  let rafId = null;
  function animate(time){
    ctx.clearRect(0, 0, width, height);
    drawStars(time);
    drawStarConnections();
    drawMouseConnections();
    rafId = requestAnimationFrame(animate);
  }

  // Pause the loop entirely while this tab isn't visible — no point
  // drawing frames nobody can see, and it saves battery/CPU.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden){
      if (rafId !== null){ cancelAnimationFrame(rafId); rafId = null; }
    } else if (rafId === null){
      rafId = requestAnimationFrame(animate);
    }
  });

  window.addEventListener('mousemove', (e) => { mouse.x = e.clientX; mouse.y = e.clientY; });
  window.addEventListener('mouseleave', () => { mouse.x = null; mouse.y = null; });
  window.addEventListener('resize', resize);

  resize();
  rafId = requestAnimationFrame(animate);
})();
