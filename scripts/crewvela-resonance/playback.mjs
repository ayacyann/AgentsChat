/** Exercise the actual local MP4s with no app, network, account or player page. */
import assert from "node:assert/strict"
import path from "node:path"
import {pathToFileURL, fileURLToPath} from "node:url"
import {chromium} from "playwright"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..")
const folder = path.join(process.env.RESONANCE_OUT ?? path.join(root,"output","crewvela-resonance"),"CrewVela-InSync")
const software = process.argv.includes("--software")
const seekOnly = process.argv.includes("--seek-only")
const choices = ["1080p60","4K60","1080p30"]
const selected = process.argv.slice(2).filter(x=>!x.startsWith("--"))
for (const item of selected) assert.ok([...choices, "web"].includes(item), "Invalid file selection")
const browser = await chromium.launch({
  channel:"msedge",
  headless:true,
  args:["--mute-audio", ...(software?["--disable-gpu","--disable-accelerated-video-decode"]:[])],
})
try {
  console.log({version:browser.version(),software,seekOnly})
  for (const choice of selected.length ? selected : choices) {
    const width=choice==="4K60"?3840:1920
    const page = await browser.newPage({offline:true,viewport:{width:1280,height:720}})
    const filename=path.join(folder,"CrewVela-InSync-"+choice+".mp4")
    await page.goto(pathToFileURL(filename).href,{waitUntil:"domcontentloaded"})
    await page.waitForFunction(()=>document.querySelector("video")?.readyState>=2)
    const status=await page.evaluate(async ({seekOnly})=>{
      const v=document.querySelector('video')
      const until=(event,ms=15000)=>new Promise((resolve,reject)=>{
        const id=setTimeout(()=>reject(new Error("Timeout on "+event)),ms)
        v.addEventListener(event,()=>{clearTimeout(id);resolve()}, {once:true})
      })
      v.pause()
      v.muted=true
      const jumps=[1.5,4.7,8.4,9.65,15,18.7,23,27.5,32,37,42.8,48,51.4,55.09,59.91,0]
      for(const t of jumps) {
        const seek=until("seeked")
        v.currentTime=t
        await seek
        if(v.error || Math.abs(v.currentTime-t)>.034)throw Error("Cannot seek to "+t)
      }
      const stats={duration:v.duration,width:v.videoWidth,height:v.videoHeight,seeks:jumps.length}
      if (seekOnly) return stats
      let pauses=0
      v.addEventListener("waiting",()=>pauses++)
      const first=v.getVideoPlaybackQuality()
      const done=until('ended',85000)
      const start=performance.now()
      let last=start, animationFrames=0
      const frame=now=>{last=now;animationFrames++;if(!v.ended)requestAnimationFrame(frame)}
      requestAnimationFrame(frame)
      await v.play()
      await done
      const final=v.getVideoPlaybackQuality()
      return {...stats,ended:v.ended,error:v.error?.message??null,waiting:pauses,
        seconds:(performance.now()-start)/1000,displayRate:animationFrames*1000/(last-start),
        decoded:final.totalVideoFrames-first.totalVideoFrames,
        dropped:final.droppedVideoFrames-first.droppedVideoFrames}
    }, {seekOnly})
    console.log(JSON.stringify({choice,...status}))
    assert.equal(status.width,width)
    assert.equal(status.height,width*9/16)
    assert.equal(status.duration,60)
    if(!seekOnly) {
      assert.equal(status.ended,true)
      assert.equal(status.error,null)
      assert.ok(Math.abs(status.seconds-60)<2.)
    }
    await page.close()
  }
} finally {await browser.close()}
