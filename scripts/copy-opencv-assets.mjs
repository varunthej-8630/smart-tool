import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const root = path.resolve(import.meta.dirname, '..');
const srcDir = path.join(root, 'node_modules', '@techstark', 'opencv-js', 'dist');
const srcFile = path.join(srcDir, 'opencv.js');
const licenseSrc = path.join(root, 'node_modules', '@techstark', 'opencv-js', 'LICENSE');
const outDir = path.join(root, 'assets');
const outFile = path.join(outDir, 'opencv.js');
const licenseOut = path.join(outDir, 'OPENCV_LICENSE.txt');
const manifestOut = path.join(outDir, 'manifest.json');

if (!fs.existsSync(srcFile)) {
  throw new Error(`Expected OpenCV asset not found at ${srcFile}. Run npm install first.`);
}

fs.mkdirSync(outDir, { recursive: true });

const originalBuffer = fs.readFileSync(srcFile);
const originalSha256 = crypto.createHash('sha256').update(originalBuffer).digest('hex');
let source = originalBuffer.toString('utf8');

/**
 * Minimal, auditable CSP patch (Apache 2.0 §4(b) modification notice in manifest.json & THIRD_PARTY_NOTICES.md).
 *
 * Why needed:
 * Unmodified @techstark/opencv-js@4.12.0-release.1 uses dynamic JS code generation in four Emscripten
 * embind helpers (2x `new Function`, 2x `new_(Function, ...)`), matching Emscripten's legacy default
 * (DYNAMIC_EXECUTION=1). Under strict CSP without `'unsafe-eval'`, Chrome throws EvalError.
 *
 * These four replacements mirror Emscripten's CSP-safe closure pattern (`DYNAMIC_EXECUTION=0`).
 * Every patch asserts an exact single match so upstream changes fail loudly.
 */
const patches = [
  {
    id: 'embind-createNamedFunction-no-eval',
    target:
      'function createNamedFunction(name,body){name=makeLegalFunctionName(name);return new Function("body","return function "+name+"() {\\n"+\'    "use strict";\'+"    return body.apply(this, arguments);\\n"+"};\\n")(body)}',
    replacement:
      'function createNamedFunction(name,body){name=makeLegalFunctionName(name);var fn=function(){"use strict";return body.apply(this,arguments);};try{Object.defineProperty(fn,"name",{value:name});}catch(e){}return fn}',
  },
  {
    id: 'embind-makeDynCaller-no-eval',
    target:
      'function makeDynCaller(dynCall){var args=[];for(var i=1;i<signature.length;++i){args.push("a"+i)}var name="dynCall_"+signature+"_"+rawFunction;var body="return function "+name+"("+args.join(", ")+") {\\n";body+="    return dynCall(rawFunction"+(args.length?", ":"")+args.join(", ")+");\\n";body+="};\\n";return new Function("dynCall","rawFunction",body)(dynCall,rawFunction)}',
    replacement:
      'function makeDynCaller(dynCall){var name="dynCall_"+signature+"_"+rawFunction;var fn=function(){var a=[rawFunction];for(var i=0;i<arguments.length;i++){a.push(arguments[i]);}return dynCall.apply(null,a);};try{Object.defineProperty(fn,"name",{value:name});}catch(e){}return fn}',
  },
  {
    id: 'embind-craftInvokerFunction-no-eval',
    target:
      'function craftInvokerFunction(humanName,argTypes,classType,cppInvokerFunc,cppTargetFunc){var argCount=argTypes.length;if(argCount<2){throwBindingError("argTypes array size mismatch! Must at least get return value and \'this\' types!")}var isClassMethodFunc=argTypes[1]!==null&&classType!==null;var needsDestructorStack=false;for(var i=1;i<argTypes.length;++i){if(argTypes[i]!==null&&argTypes[i].destructorFunction===undefined){needsDestructorStack=true;break}}var returns=argTypes[0].name!=="void";var argsList="";var argsListWired="";for(var i=0;i<argCount-2;++i){argsList+=(i!==0?", ":"")+"arg"+i;argsListWired+=(i!==0?", ":"")+"arg"+i+"Wired"}var invokerFnBody="return function "+makeLegalFunctionName(humanName)+"("+argsList+") {\\n"+"if (arguments.length !== "+(argCount-2)+") {\\n"+"throwBindingError(\'function "+humanName+" called with \' + arguments.length + \' arguments, expected "+(argCount-2)+" args!\');\\n"+"}\\n";if(needsDestructorStack){invokerFnBody+="var destructors = [];\\n"}var dtorStack=needsDestructorStack?"destructors":"null";var args1=["throwBindingError","invoker","fn","runDestructors","retType","classParam"];var args2=[throwBindingError,cppInvokerFunc,cppTargetFunc,runDestructors,argTypes[0],argTypes[1]];if(isClassMethodFunc){invokerFnBody+="var thisWired = classParam.toWireType("+dtorStack+", this);\\n"}for(var i=0;i<argCount-2;++i){invokerFnBody+="var arg"+i+"Wired = argType"+i+".toWireType("+dtorStack+", arg"+i+"); // "+argTypes[i+2].name+"\\n";args1.push("argType"+i);args2.push(argTypes[i+2])}if(isClassMethodFunc){argsListWired="thisWired"+(argsListWired.length>0?", ":"")+argsListWired}invokerFnBody+=(returns?"var rv = ":"")+"invoker(fn"+(argsListWired.length>0?", ":"")+argsListWired+");\\n";if(needsDestructorStack){invokerFnBody+="runDestructors(destructors);\\n"}else{for(var i=isClassMethodFunc?1:2;i<argTypes.length;++i){var paramName=i===1?"thisWired":"arg"+(i-2)+"Wired";if(argTypes[i].destructorFunction!==null){invokerFnBody+=paramName+"_dtor("+paramName+"); // "+argTypes[i].name+"\\n";args1.push(paramName+"_dtor");args2.push(argTypes[i].destructorFunction)}}}if(returns){invokerFnBody+="var ret = retType.fromWireType(rv);\\n"+"return ret;\\n"}else{}invokerFnBody+="}\\n";args1.push(invokerFnBody);var invokerFunction=new_(Function,args1).apply(null,args2);return invokerFunction}',
    replacement:
      'function craftInvokerFunction(humanName,argTypes,classType,cppInvokerFunc,cppTargetFunc){var argCount=argTypes.length;if(argCount<2){throwBindingError("argTypes array size mismatch! Must at least get return value and \'this\' types!")}var isClassMethodFunc=argTypes[1]!==null&&classType!==null;var needsDestructorStack=false;for(var i=1;i<argTypes.length;++i){if(argTypes[i]!==null&&argTypes[i].destructorFunction===undefined){needsDestructorStack=true;break}}var returns=argTypes[0].name!=="void";var expectedArgs=argCount-2;var retType=argTypes[0];var classParam=argTypes[1];var paramTypes=argTypes.slice(2);var invokerFn=function(){if(arguments.length!==expectedArgs){throwBindingError("function "+humanName+" called with "+arguments.length+" arguments, expected "+expectedArgs+" args!")}var destructors=needsDestructorStack?[]:null;var wiredArgs=[cppTargetFunc];var thisWired;if(isClassMethodFunc){thisWired=classParam.toWireType(destructors,this);wiredArgs.push(thisWired)}var argWired=[];for(var i=0;i<expectedArgs;++i){var w=paramTypes[i].toWireType(destructors,arguments[i]);argWired.push(w);wiredArgs.push(w)}var rv=cppInvokerFunc.apply(null,wiredArgs);if(needsDestructorStack){runDestructors(destructors)}else{if(isClassMethodFunc&&classParam.destructorFunction!==null){classParam.destructorFunction(thisWired)}for(var i=0;i<expectedArgs;++i){if(paramTypes[i].destructorFunction!==null){paramTypes[i].destructorFunction(argWired[i])}}}if(returns){return retType.fromWireType(rv)}};try{Object.defineProperty(invokerFn,"name",{value:makeLegalFunctionName(humanName)})}catch(e){}return invokerFn}',
  },
  {
    id: 'embind-emval-get-method-caller-no-eval',
    target:
      'function __emval_get_method_caller(argCount,argTypes){var types=__emval_lookupTypes(argCount,argTypes);var retType=types[0];var signatureName=retType.name+"_$"+types.slice(1).map(function(t){return t.name}).join("_")+"$";var params=["retType"];var args=[retType];var argsList="";for(var i=0;i<argCount-1;++i){argsList+=(i!==0?", ":"")+"arg"+i;params.push("argType"+i);args.push(types[1+i])}var functionName=makeLegalFunctionName("methodCaller_"+signatureName);var functionBody="return function "+functionName+"(handle, name, destructors, args) {\\n";var offset=0;for(var i=0;i<argCount-1;++i){functionBody+="    var arg"+i+" = argType"+i+".readValueFromPointer(args"+(offset?"+"+offset:"")+");\\n";offset+=types[i+1]["argPackAdvance"]}functionBody+="    var rv = handle[name]("+argsList+");\\n";for(var i=0;i<argCount-1;++i){if(types[i+1]["deleteObject"]){functionBody+="    argType"+i+".deleteObject(arg"+i+");\\n"}}if(!retType.isVoid){functionBody+="    return retType.toWireType(destructors, rv);\\n"}functionBody+="};\\n";params.push(functionBody);var invokerFunction=new_(Function,params).apply(null,args);return __emval_addMethodCaller(invokerFunction)}',
    replacement:
      'function __emval_get_method_caller(argCount,argTypes){var types=__emval_lookupTypes(argCount,argTypes);var retType=types[0];var signatureName=retType.name+"_$"+types.slice(1).map(function(t){return t.name}).join("_")+"$";var functionName=makeLegalFunctionName("methodCaller_"+signatureName);var invokerFunction=function(handle,name,destructors,args){var callArgs=[];var offset=0;for(var i=0;i<argCount-1;++i){var t=types[1+i];callArgs.push(t.readValueFromPointer(args+offset));offset+=t["argPackAdvance"]}var rv=handle[name].apply(handle,callArgs);for(var i=0;i<argCount-1;++i){var t2=types[1+i];if(t2["deleteObject"]){t2.deleteObject(callArgs[i])}}if(!retType.isVoid){return retType.toWireType(destructors,rv)}};try{Object.defineProperty(invokerFunction,"name",{value:functionName})}catch(e){}return __emval_addMethodCaller(invokerFunction)}',
  },
  {
    id: 'wasm-skip-fetch-for-data-uri',
    target:
      'function getBinaryPromise(){if(!wasmBinary&&(ENVIRONMENT_IS_WEB||ENVIRONMENT_IS_WORKER)&&typeof fetch==="function"){',
    replacement:
      'function getBinaryPromise(){if(!wasmBinary&&!isDataURI(wasmBinaryFile)&&(ENVIRONMENT_IS_WEB||ENVIRONMENT_IS_WORKER)&&typeof fetch==="function"){',
  },
];

for (const patch of patches) {
  const occurrences = source.split(patch.target).length - 1;
  if (occurrences !== 1) {
    throw new Error(
      `CSP patch '${patch.id}' expected exactly 1 match in opencv.js, found ${occurrences}. Refusing silent mismatch.`,
    );
  }
  source = source.replace(patch.target, patch.replacement);
}

// Verify zero dynamic code execution remains in the executable body.
const checks = {
  newFunction: (source.match(/\bnew\s+Function\b/g) || []).length,
  newUnderscoreFunction: (source.match(/new_\s*\(\s*Function\b/g) || []).length,
  bareFunctionCall: (source.match(/\bFunction\s*\(/g) || []).length,
  evalCall: (source.match(/\beval\s*\(/g) || []).length,
};
if (Object.values(checks).some((n) => n !== 0)) {
  throw new Error(`Patched opencv.js still contains dynamic code evaluation: ${JSON.stringify(checks)}`);
}

const headerNotice =
  '/* Modified by @printhub/smart-tools (Apache-2.0 sec. 4(b)): replaced four Emscripten embind dynamic-code-gen helpers (createNamedFunction, makeDynCaller, craftInvokerFunction, __emval_get_method_caller) with CSP-safe closures and bypassed fetch() for embedded WASM data URIs in getBinaryPromise() for strict CSP (script-src \'self\' \'wasm-unsafe-eval\'; connect-src \'self\'). */\n';
const patchedBuffer = Buffer.from(headerNotice + source, 'utf8');
const patchedSha256 = crypto.createHash('sha256').update(patchedBuffer).digest('hex');
const gzipBytes = zlib.gzipSync(patchedBuffer, { level: 9 }).length;
const brotliBytes = zlib.brotliCompressSync(patchedBuffer, {
  params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 6 },
}).length;

fs.writeFileSync(outFile, patchedBuffer);
fs.copyFileSync(licenseSrc, licenseOut);

const pkgJson = JSON.parse(
  fs.readFileSync(path.join(root, 'node_modules', '@techstark', 'opencv-js', 'package.json'), 'utf8'),
);

const manifest = {
  package: pkgJson.name,
  version: pkgJson.version,
  license: pkgJson.license,
  distributionFormat: 'single-js-with-inline-base64-wasm',
  separateWasmFile: false,
  patched: true,
  modifications: patches.map((p) => p.id),
  remainingDynamicEvalChecks: checks,
  files: [
    {
      name: 'opencv.js',
      originalRawBytes: originalBuffer.length,
      originalSha256,
      rawBytes: patchedBuffer.length,
      gzip9Bytes: gzipBytes,
      brotli6Bytes: brotliBytes,
      sha256: patchedSha256,
    },
  ],
};

fs.writeFileSync(manifestOut, `${JSON.stringify(manifest, null, 2)}\n`);
console.log('[assets:copy] Generated CSP-safe self-hosted OpenCV asset:', JSON.stringify(manifest, null, 2));
