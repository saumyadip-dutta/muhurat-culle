# Muhurat Culler

ওয়েডিং ও ইভেন্ট শুটের ঝাপসা আর অন্ধকার ছবি আলাদা করার ওয়েব অ্যাপ। ছবি তোমার কম্পিউটারেই থাকে, কোথাও আপলোড হয় না।

## চালানো
`index.html` ডাবল-ক্লিক করো (Chrome/Edge)। ZIP বানাতে JSZip লোড করার জন্য ইন্টারনেট লাগে।

## GitHub Pages
1. GitHub-এ নতুন repository বানাও।
2. এই ফোল্ডারের সব ফাইল আপলোড করো (অথবা `git init && git add . && git commit -m "first" && git branch -M main`, তারপর remote যোগ করে `git push -u origin main`)।
3. Settings → Pages → Deploy from a branch → `main` / `(root)` → Save।

## ব্যবহার
- **Add photos / Add folder** বা drag & drop।
- **Blur limit / Dark limit** বাড়ালে বাছাই বেশি কড়া হয়।
- ছবিতে ক্লিক করো: ← → বদলায়, `K` ভালো বলে রাখে, `X` বা `Delete` সরায়/ফেরায়।
- **Download good photos** চাপলে ZIP নামে; ৫০০ MB-র বেশি হলে কয়েক ভাগে। ব্রাউজার একাধিক ডাউনলোডের অনুমতি চাইলে Allow করো।

## সীমাবদ্ধতা
- "সরানো" মানে শুধু ZIP থেকে বাদ; আসল ফাইল ডিলিট হয় না।
- RAW (CR3, NEF, ARW) পড়া যায় না। HEIC বেশিরভাগ ব্রাউজারে "Unreadable" দেখাবে।
- পেজ রিফ্রেশ করলে বাছাই মুছে যায়।
- অটো বাছাই অনুমানমাত্র। রাতের বা ইচ্ছাকৃত motion blur ছবি নিজে দেখে নিও।

## টেস্ট
`npm test` (Node 18+)
