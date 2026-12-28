import json, os, urllib.request
req = urllib.request.Request('https://api.elevenlabs.io/v1/voices', headers={'xi-api-key': os.environ['ELEVENLABS_API_KEY']})
for v in json.load(urllib.request.urlopen(req, timeout=60))['voices']:
    l = v.get('labels') or {}
    print(v['voice_id'], '|', v['name'], '|', l.get('gender'), l.get('accent'), l.get('age'), l.get('descriptive') or l.get('description'), '|', l.get('use_case'))
