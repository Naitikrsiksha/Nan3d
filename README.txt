NAN3D - apni duniya ko 3D banao
================================

PHONE PAR CHALANA (Android)
1. Zip ko extract karo (file manager > Extract).
2. Pydroid 3 kholo > folder icon > Nan3d/server.py kholo > Run (play button).
3. Chrome mein kholo:  http://localhost:8000
4. Chrome menu (3 dot) > "Add to Home screen" / "Install app".
   Ek baar khulne ke baad app offline bhi chalni chahiye.

Note: server.py ko file ki tarah double-click karke nahi, Python se chalana hai.
index.html ko seedha kholne se app nahi chalegi.

LIVE CAMERA SCAN KE LIYE ZAROORI
- ARCore support wala Android phone
- Chrome (latest), aur "Google Play Services for AR" installed
- Acchi roshni
iPhone par live scan nahi chalta (editing aur import/export chal sakte hain).

SCAN KAISE KARE
1. Chhota object / Bada object / Poora room chuno, camera permission do.
2. Object mode mein object ko beech wale gole mein rakho.
3. 20-60 second dheere-dheere chaaron taraf aur upar se ghoomo.
4. "Done" dabao.
Kaanch, sheesha, chamakdar ya bilkul kaali cheezein theek se scan nahi hoti.
Bahut patli cheezein (taar, pattiyan) toot sakti hain.

TOOLS
Move   : move, ghumao, size, 90 degree, floor par rakho, center, exact size (cm),
         mirror, naapo (do point ki doori)
Saaf   : crop, floor/table hatao, kachra hatao, holes bharo, smooth,
         polygon kam/zyada, andar-bahar palto, tukde alag karo
Brush  : mitao, smooth, ubhaaro, dabao, paint, color uthao, poora rang,
         brightness, black & white
Add    : cube, gola, cylinder, cone, plane, file import
Objects: chhupao, naam badlo, copy, delete, sabko jodo
Export : GLB, OBJ, PLY, STL (mm), project save/open, photo, 360 video
Upar   : undo, redo, view (solid/flat/wireframe/points), model par zoom

View ghumana: ek ungli. Zoom/pan: do ungli.

SEEMAYEIN (pehla version)
- Color vertex color hai, photo jaisi HD texture nahi.
- Naap andaazan hai; engineering ya medical kaam ke liye bharosa mat karo.
- GLB import mein texture images nahi aati, sirf shape aur vertex color.
- FBX aur USDZ abhi nahi hain.
- Data phone ke browser mein rehta hai. Browser data clear karne se ud jaayega,
  isliye "Project save" karte raho.

APK / PLAY STORE
1. Is folder ko kisi HTTPS hosting par daalo (jaise GitHub Pages ya Netlify).
2. pwabuilder.com par wo link do aur Android package (APK/AAB) banao.
3. Play Store ke liye apna developer account chahiye.
