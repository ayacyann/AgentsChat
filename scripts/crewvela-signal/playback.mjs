/** Local playback and presentation check using the project's own Playwright install. */
import { chromium } from "playwright";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const files = {
  "Public-4K60": [3840, 60],
  "Public-1080p60": [1920, 60],
  "4K60": [3840, 60],
  "1080p60": [1920, 60],
  "1080p30": [1920, 30],
};
const versions = process.argv.slice(2).filter(v => v in files);
if (!versions.length) throw new Error(`Select a version from ${Object.keys(files).join(", ")}.`);
const software = process.argv.includes("--software");
const onlySeek = process.argv.includes("--seek-only");
const browser = await chromium.launch({
  channel: "msedge",
  headless: true,
  args: ["--mute-audio", ...(software ? ["--disable-gpu", "--disable-accelerated-video-decode"] : [])],
});
console.log(JSON.stringify({ version: browser.version(), software, onlySeek }));
try {
  for (const version of versions) {
    const file = pathToFileURL(resolve("output","crewvela-signal-clean","CrewVela-Relay-v2-"+version+".mp4"));
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, offline: true });
    await page.goto(file.href, {waitUntil: "domcontentloaded"});
    await page.waitForFunction(() => document.querySelector("video")?.readyState >= 2, null, { timeout: 15000 });
    const [width, fps] = files[version];
    const info = await page.evaluate(async ({width, onlySeek}) => {
      const v = document.querySelector("video");
      v.muted = true;
      v.pause();
      const wait = (event, timeout) => new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("Timed out for " + event)), timeout);
        v.addEventListener(event, () => {clearTimeout(timer);resolve();}, {once:true});
      });
      const metadata = {duration:v.duration,width:v.videoWidth,height:v.videoHeight,last:v.seekable.end(0)};
      if (metadata.width !== width || metadata.duration !== 60 || metadata.last !== 60)
        throw new Error("Unexpected media metadata "+JSON.stringify(metadata));
      for (const at of [2,11,18.5,28.2,43.5,55.6,59.95,0]) {
        const seek = wait("seeked", 15000);
        v.currentTime = at;
        await seek;
        if (Math.abs(v.currentTime - at) > .04 || v.error) throw new Error("Bad seek at "+at);
      }
      if (onlySeek) return metadata;
      const start=v.getVideoPlaybackQuality();
      let last=start,waiting=0;
      const samples=[];
      v.addEventListener("waiting",()=>{waiting++});
      const sample=()=>{
        const now=v.getVideoPlaybackQuality();
        const delta=now.droppedVideoFrames-last.droppedVideoFrames;
        samples.push([Number(v.currentTime.toFixed(2)),now.totalVideoFrames-last.totalVideoFrames,delta]);
        last=now;
      };
      const finish=wait("ended",90000);
      const t=performance.now();
      const animationTimes=[];
      const presentedMedia=[];
      const paint=time=>{
        animationTimes.push(time);
        if(!v.ended) requestAnimationFrame(paint);
      };
      const present=(_,frame)=>{
        presentedMedia.push(frame.mediaTime);
        if(!v.ended) v.requestVideoFrameCallback(present);
      };
      requestAnimationFrame(paint);
      v.requestVideoFrameCallback(present);
      await v.play();
      const timer=setInterval(sample,3000);
      await finish;
      clearInterval(timer);
      sample();
      if(v.error || !v.ended)throw new Error(v.error?.message || "Ended event mismatch");
      return {metadata,ended:v.ended,wallTime:(performance.now()-t)/1000,waiting,
        refreshHz:1000*(animationTimes.length-1)/(animationTimes.at(-1)-animationTimes[0]),
        presented:presentedMedia.length,
        total:last.totalVideoFrames-start.totalVideoFrames,
        dropped:last.droppedVideoFrames-start.droppedVideoFrames,samples};
    },{width,onlySeek});
    console.log(JSON.stringify({version,fps,...info}));
    await page.close();
  }
} finally {
  await browser.close();
}
