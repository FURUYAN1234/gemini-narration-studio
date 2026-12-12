import path from 'node:path';
import {readFile,writeFile,mkdtemp,rm} from 'node:fs/promises';
import {run} from './blender.mjs';
import {wrapPCM} from './openai.mjs';

// PowerShell never receives text from the script as a command or argument.
const script=[
 "$ErrorActionPreference='Stop'",
 "Add-Type -AssemblyName System.Speech",
 "$s=[System.Speech.Synthesis.SpeechSynthesizer]::new()",
 "try {",
 "$voices=@($s.GetInstalledVoices() | Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.Name -eq 'ja-JP' } | ForEach-Object { $_.VoiceInfo.Name })",
 "if(!$voices.Count){throw 'NO_JAPANESE_VOICE'}",
 "$name=if($voices -contains 'Microsoft Sayaka'){'Microsoft Sayaka'}else{$voices[0]}",
 "$s.SelectVoice($name)",
 "$s.Rate=1",
 "$s.SetOutputToWaveFile((Join-Path ([Environment]::CurrentDirectory) 'out.wav'))",
 "$s.Speak([IO.File]::ReadAllText((Join-Path ([Environment]::CurrentDirectory) 'speech.txt'),[Text.Encoding]::UTF8))",
 "Write-Output $name",
 "} finally { $s.Dispose() }"
].join('\n');
export async function scratchVoice(text,dir,ffmpeg,signal){
 if(process.platform!=='win32')throw new Error('WINDOWS_SPEECH_REQUIRED');
 const cwd=await mkdtemp(path.join(dir,'speech-'));
 try{
  await writeFile(path.join(cwd,'speech.txt'),text,'utf8');
  const name=await run(path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),['-NoLogo','-NoProfile','-NonInteractive','-Command',script],{cwd,signal,timeout:60000});
  await run(ffmpeg,['-nostdin','-v','error','-i','out.wav','-ar','24000','-ac','1','-f','s16le','voice.pcm'],{cwd,signal});
  return {voice:name.trim(),bytes:wrapPCM(await readFile(path.join(cwd,'voice.pcm')))};
 }finally{await rm(cwd,{recursive:true,force:true})}
}
