# ခရီးစရိတ်

ခရီးစဉ်တစ်ခုဖွင့်ပြီး သွားမယ့်သူတွေရဲ့ အမည်ကို ထည့်ပါ။ အသုံးစရိတ်တစ်ခုစီမှာ စိုက်ရှင်းသူနဲ့ ဘယ်သူတွေအတွက် ကျသင့်လဲ ရွေးပါ။ အက်ပ်က ရွေးထားတဲ့သူတွေကို အညီအမျှ ခွဲပေးပြီး ကျပ်ပြည့်ခွဲမရတဲ့ အကြွင်းကို ရွေးထားသူတွေရဲ့ စာရင်းအစဉ်အတိုင်း တစ်ကျပ်စီ ပေါင်းပေးတယ်။

ပေးရမယ့် စာရင်းကနေ တကယ်ပေးပြီးတဲ့ ပမာဏကို ထည့်မှတ်ပါ။ အက်ပ်က လူတိုင်းရဲ့ လက်ကျန်ကို ပြန်တွက်ပြီး ပေးဖို့ကျန်တဲ့သူနဲ့ လက်ခံရမယ့်သူကို ပြပေးတယ်။

## စက်ထဲမှာ စမ်းသုံးရန်

Repository folder မှာ `npx --yes http-server . -p 8080 -c-1` ကို run ပြီး [localhost:8080](http://localhost:8080) ကို ဖွင့်ပါ။ Firebase config မထည့်ရသေးချိန်မှာ စမ်းသုံးထားတဲ့ စာရင်းကို လက်ရှိ browser မှာ သိမ်းတယ်။ Firebase ချိတ်လိုက်တဲ့အခါ Google account ဖြင့် ဝင်ပြီး Firestore စာရင်းကို သုံးနိုင်တယ်။ စမ်းသုံးစာရင်းက browser ထဲမှာပဲ ကျန်မယ်။

## Firebase ချိတ်ရန်

1. [Firebase Console](https://console.firebase.google.com/) မှာ project တစ်ခုဖွင့်၊ Web app မှတ်ပုံတင်ပြီး ရလာတဲ့ Web app config ကို `firebase-config.mjs` မှာ ထည့်ပါ။ [Firebase Web setup](https://firebase.google.com/docs/web/setup)
2. Authentication မှာ Google provider ဖွင့်ပြီး GitHub Pages domain ကို Authorized domains ထဲ ထည့်ပါ။ စက်ထဲမှာ Google sign-in စမ်းမယ်ဆိုရင် `localhost` ကိုလည်း စစ်ပါ။ [Google sign-in setup](https://firebase.google.com/docs/auth/web/google-signin)
3. Cloud Firestore database ဖွင့်ပြီး `npx firebase-tools deploy --only firestore:rules --project YOUR_PROJECT_ID` ဖြင့် rules ကို တင်ပါ။ Firebase CLI မှာ အရင် login ဝင်ထားရမယ်။

ခရီးစဉ်စာရင်းကို ဖန်တီးသူရဲ့ Google account နဲ့ သိမ်းထားပြီး အဲဒီ account နဲ့ ဝင်ထားတဲ့ စက်တွေမှာ ပြန်ဖွင့်နိုင်တယ်။ ခရီးသွားသူတွေရဲ့ အမည်တွေကို စာရင်းထဲမှာ ထည့်နိုင်တယ်။

## GitHub Pages

GitHub repository ကို push လုပ်ပြီး Settings → Pages မှာ **Deploy from a branch** ကို ရွေးပါ။ Source ကို repository ရဲ့ default branch နဲ့ **/(root)** ထားပါ။ [GitHub Pages publishing source](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)
