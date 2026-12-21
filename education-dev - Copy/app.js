(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var shareClassroom = $("share-classroom");
  if (shareClassroom) {
    shareClassroom.addEventListener("click", async function () {
      var status = $("share-classroom-status");
      var config = window.EDUCATION_LOCAL_CONFIG;
      status.textContent = "";
      if (!config || !config.playerOrigin) {
        status.textContent = "The classroom link is unavailable. Reload the local preview and try again.";
        return;
      }
      var link = new URL("/player.html", config.playerOrigin).href;
      var shareFailed = false;
      if (navigator.share) {
        try {
          await navigator.share({ title: "Join my StoryBridge classroom",
            text: "Open this link and enter your classroom code:", url: link });
          return;
        } catch (error) {
          if (error && error.name === "AbortError") return;
          console.error("Could not share the classroom link", error);
          shareFailed = true;
        }
      }
      try {
        if (navigator.clipboard && window.isSecureContext) {
          await navigator.clipboard.writeText(link);
        } else {
          var field = document.createElement("textarea");
          field.value = link; field.setAttribute("readonly", "");
          field.style.position = "fixed"; field.style.opacity = "0";
          document.body.appendChild(field);
          try {
            field.select();
            if (!document.execCommand("copy")) throw new Error("Copy failed");
          } finally { document.body.removeChild(field); }
        }
        status.textContent = (shareFailed ? "Sharing was unavailable. " : "") +
          "Link copied! Send it to your players along with the classroom code.";
      } catch (error) {
        console.error("Could not copy the classroom link", error);
        status.textContent = "Couldn't copy automatically. Copy this link: " + link;
      }
    });
    return;
  }
  var message = $("message");
  var client;
  var timer = null;
  var room = null;
  var access = null;
  var identity = null;
  var busy = false;
  var termsVersion = "education-draft-2026-12-20.3";
  var termsResolve = null, termsRequest = 0, termsLoaded = false, termsReachedEnd = false;
  // Address metadata adapted from Google's libaddressinput, Apache-2.0; see README.
  var addressFormats = {
    AC: {"f":"%N%n%O%n%A%n%C%n%Z"},
    AD: {"f":"%N%n%O%n%A%n%Z %C"},
    AE: {"f":"%N%n%O%n%A%n%S","r":"AS","S":"emirate"},
    AF: {"f":"%N%n%O%n%A%n%C%n%Z"},
    AG: {"r":"A"},
    AI: {"f":"%N%n%O%n%A%n%C%n%Z"},
    AL: {"f":"%N%n%O%n%A%n%Z%n%C"},
    AM: {"f":"%N%n%O%n%A%n%Z%n%C%n%S"},
    AO: {},
    AQ: {},
    AR: {"f":"%N%n%O%n%A%n%Z %C%n%S"},
    AS: {"f":"%N%n%O%n%A%n%C %S %Z","r":"ACSZ","S":"state","Z":"zip"},
    AT: {"f":"%O%n%N%n%A%n%Z %C","r":"ACZ"},
    AU: {"f":"%O%n%N%n%A%n%C %S %Z","r":"ACSZ","C":"suburb","S":"state"},
    AW: {},
    AX: {"f":"%O%n%N%n%A%nAX-%Z %C%nÅLAND","r":"ACZ"},
    AZ: {"f":"%N%n%O%n%A%nAZ %Z %C"},
    BA: {"f":"%N%n%O%n%A%n%Z %C"},
    BB: {"f":"%N%n%O%n%A%n%C, %S %Z","S":"parish"},
    BD: {"f":"%N%n%O%n%A%n%C - %Z"},
    BE: {"f":"%O%n%N%n%A%n%Z %C","r":"ACZ"},
    BF: {"f":"%N%n%O%n%A%n%C %X"},
    BG: {"f":"%N%n%O%n%A%n%Z %C"},
    BH: {"f":"%N%n%O%n%A%n%C %Z"},
    BI: {},
    BJ: {},
    BL: {"f":"%O%n%N%n%A%n%Z %C %X","r":"ACZ"},
    BM: {"f":"%N%n%O%n%A%n%C %Z"},
    BN: {"f":"%N%n%O%n%A%n%C %Z"},
    BO: {},
    BQ: {},
    BR: {"f":"%O%n%N%n%A%n%D%n%C-%S%n%Z","r":"ASCZ","D":"neighborhood","S":"state"},
    BS: {"f":"%N%n%O%n%A%n%C, %S","S":"island"},
    BT: {"f":"%N%n%O%n%A%n%C %Z"},
    BV: {},
    BW: {},
    BY: {"f":"%O%n%N%n%A%n%Z, %C%n%S"},
    BZ: {},
    CA: {"f":"%N%n%O%n%A%n%C %S %Z","r":"ACSZ"},
    CC: {"f":"%O%n%N%n%A%n%C %S %Z"},
    CD: {},
    CF: {},
    CG: {},
    CH: {"f":"%O%n%N%n%A%nCH-%Z %C","r":"ACZ"},
    CI: {"f":"%N%n%O%n%X %A %C %X"},
    CK: {},
    CL: {"f":"%N%n%O%n%A%n%Z %C%n%S"},
    CM: {},
    CN: {"f":"%Z%n%S%C%D%n%A%n%O%n%N","r":"ACSZ","D":"district"},
    CO: {"f":"%N%n%O%n%A%n%D%n%C, %S, %Z","r":"AS","S":"department"},
    CR: {"f":"%N%n%O%n%A%n%S, %C%n%Z","r":"ACS"},
    CU: {"f":"%N%n%O%n%A%n%C %S%n%Z"},
    CV: {"f":"%N%n%O%n%A%n%Z %C%n%S","S":"island"},
    CW: {},
    CX: {"f":"%O%n%N%n%A%n%C %S %Z"},
    CY: {"f":"%N%n%O%n%A%n%Z %C"},
    CZ: {"f":"%N%n%O%n%A%n%Z %C","r":"ACZ"},
    DE: {"f":"%N%n%O%n%A%n%Z %C","r":"ACZ"},
    DJ: {},
    DK: {"f":"%N%n%O%n%A%n%Z %C","r":"ACZ"},
    DM: {},
    DO: {"f":"%N%n%O%n%A%n%Z %C"},
    DZ: {"f":"%N%n%O%n%A%n%Z %C"},
    EC: {"f":"%N%n%O%n%A%n%Z%n%C"},
    EE: {"f":"%N%n%O%n%A%n%Z %C %S","r":"ACZ","l":{"C":"City/Parish","S":"Region"}},
    EG: {"f":"%N%n%O%n%A%n%C%n%S%n%Z"},
    EH: {"f":"%N%n%O%n%A%n%Z %C"},
    ER: {},
    ES: {"f":"%N%n%O%n%A%n%Z %C %S","r":"ACSZ"},
    ET: {"f":"%N%n%O%n%A%n%Z %C"},
    FI: {"f":"%O%n%N%n%A%nFI-%Z %C","r":"ACZ"},
    FJ: {},
    FK: {"f":"%N%n%O%n%A%n%C%n%Z","r":"ACZ"},
    FM: {"f":"%N%n%O%n%A%n%C %S %Z","r":"ACSZ","S":"state","Z":"zip"},
    FO: {"f":"%N%n%O%n%A%nFO%Z %C"},
    FR: {"f":"%O%n%N%n%A%n%Z %C","r":"ACZ"},
    GA: {},
    GB: {"f":"%N%n%O%n%A%n%C%n%Z","r":"ACZ","C":"post_town","l":{"Z":"Postcode"}},
    GD: {},
    GE: {"f":"%N%n%O%n%A%n%Z %C"},
    GF: {"f":"%O%n%N%n%A%n%Z %C %X","r":"ACZ"},
    GG: {"f":"%N%n%O%n%A%n%C%nGUERNSEY%n%Z","r":"ACZ"},
    GH: {},
    GI: {"f":"%N%n%O%n%A%nGIBRALTAR%n%Z","r":"A"},
    GL: {"f":"%N%n%O%n%A%n%Z %C","r":"ACZ"},
    GM: {},
    GN: {"f":"%N%n%O%n%Z %A %C"},
    GP: {"f":"%O%n%N%n%A%n%Z %C %X","r":"ACZ"},
    GQ: {},
    GR: {"f":"%N%n%O%n%A%n%Z %C","r":"ACZ"},
    GS: {"f":"%N%n%O%n%A%n%n%C%n%Z","r":"ACZ"},
    GT: {"f":"%N%n%O%n%A%n%Z- %C"},
    GU: {"f":"%N%n%O%n%A%n%C %Z","r":"ACZ","Z":"zip"},
    GW: {"f":"%N%n%O%n%A%n%Z %C"},
    GY: {},
    HK: {"f":"%S%n%C%n%A%n%O%n%N","r":"AS","C":"district","S":"area"},
    HM: {"f":"%O%n%N%n%A%n%C %S %Z"},
    HN: {"f":"%N%n%O%n%A%n%C, %S%n%Z","r":"ACS","S":"department"},
    HR: {"f":"%N%n%O%n%A%nHR-%Z %C"},
    HT: {"f":"%N%n%O%n%A%nHT%Z %C"},
    HU: {"f":"%N%n%O%n%C%n%A%n%Z","r":"ACZ"},
    ID: {"f":"%N%n%O%n%A%n%C%n%S %Z","r":"AS"},
    IE: {"f":"%N%n%O%n%A%n%D%n%C%n%S%n%Z","D":"townland","S":"county","Z":"eircode"},
    IL: {"f":"%N%n%O%n%A%n%C %Z"},
    IM: {"f":"%N%n%O%n%A%n%C%n%Z","r":"ACZ"},
    IN: {"f":"%N%n%O%n%A%n%T%n%F%n%L%n%C %Z%n%S","r":"ACSZ","S":"state","Z":"pin"},
    IO: {"f":"%N%n%O%n%A%n%C%n%Z","r":"ACZ"},
    IQ: {"f":"%O%n%N%n%A%n%C, %S%n%Z","r":"ACS"},
    IR: {"f":"%O%n%N%n%S%n%C, %D%n%A%n%Z","D":"neighborhood"},
    IS: {"f":"%N%n%O%n%A%n%Z %C"},
    IT: {"f":"%N%n%O%n%A%n%Z %C %S","r":"ACSZ"},
    JE: {"f":"%N%n%O%n%A%n%C%nJERSEY%n%Z","r":"ACZ"},
    JM: {"f":"%N%n%O%n%A%n%C%n%S %X","r":"ACS","S":"parish"},
    JO: {"f":"%N%n%O%n%A%n%C %Z"},
    JP: {"f":"〒%Z%n%S%n%A%n%O%n%N","r":"ASZ","S":"prefecture"},
    KE: {"f":"%N%n%O%n%A%n%C%n%Z"},
    KG: {"f":"%N%n%O%n%A%n%Z %C"},
    KH: {"f":"%N%n%O%n%A%n%C %Z"},
    KI: {"f":"%N%n%O%n%A%n%S%n%C","S":"island"},
    KM: {},
    KN: {"f":"%N%n%O%n%A%n%C, %S","r":"ACS","S":"island"},
    KP: {"f":"%Z%n%S%n%C%n%A%n%O%n%N"},
    KR: {"f":"%S %C%D%n%A%n%O%n%N%n%Z","r":"ACSZ","D":"district","S":"do_si"},
    KW: {"f":"%N%n%O%n%A%n%Z %C"},
    KY: {"f":"%N%n%O%n%A%n%S %Z","r":"AS","S":"island"},
    KZ: {"f":"%Z%n%S%n%C%n%A%n%O%n%N"},
    LA: {"f":"%N%n%O%n%A%n%Z %C"},
    LB: {"f":"%N%n%O%n%A%n%C %Z"},
    LC: {},
    LI: {"f":"%O%n%N%n%A%nFL-%Z %C","r":"ACZ"},
    LK: {"f":"%N%n%O%n%A%n%C%n%Z"},
    LR: {"f":"%N%n%O%n%A%n%Z %C"},
    LS: {"f":"%N%n%O%n%A%n%C %Z"},
    LT: {"f":"%O%n%N%n%A%nLT-%Z %C %S","r":"ACZ"},
    LU: {"f":"%O%n%N%n%A%nL-%Z %C","r":"ACZ"},
    LV: {"f":"%N%n%O%n%A%n%S%n%C, %Z","r":"ACZ","l":{"C":"Municipality","S":"Parish/town"}},
    LY: {},
    MA: {"f":"%N%n%O%n%A%n%Z %C"},
    MC: {"f":"%N%n%O%n%A%nMC-%Z %C %X"},
    MD: {"f":"%N%n%O%n%A%nMD-%Z %C"},
    ME: {"f":"%N%n%O%n%A%n%Z %C"},
    MF: {"f":"%O%n%N%n%A%n%Z %C %X","r":"ACZ"},
    MG: {"f":"%N%n%O%n%A%n%Z %C"},
    MH: {"f":"%N%n%O%n%A%n%C %S %Z","r":"ACSZ","S":"state","Z":"zip"},
    MK: {"f":"%N%n%O%n%A%n%Z %C"},
    ML: {},
    MM: {"f":"%N%n%O%n%A%n%C, %Z"},
    MN: {"f":"%N%n%O%n%A%n%C%n%S %Z"},
    MO: {"f":"%A%n%O%n%N","r":"A"},
    MP: {"f":"%N%n%O%n%A%n%C %S %Z","r":"ACSZ","S":"state","Z":"zip"},
    MQ: {"f":"%O%n%N%n%A%n%Z %C %X","r":"ACZ"},
    MR: {},
    MS: {},
    MT: {"f":"%N%n%O%n%A%n%C %Z"},
    MU: {"f":"%N%n%O%n%A%n%Z%n%C"},
    MV: {"f":"%N%n%O%n%A%n%C %Z"},
    MW: {"f":"%N%n%O%n%A%n%C %X"},
    MX: {"f":"%N%n%O%n%A%n%D%n%Z %C, %S","r":"ACSZ","D":"neighborhood","S":"state"},
    MY: {"f":"%N%n%O%n%A%n%D%n%Z %C%n%S","r":"ACZ","D":"village_township","S":"state"},
    MZ: {"f":"%N%n%O%n%A%n%Z %C%S"},
    NA: {"f":"%N%n%O%n%A%n%C%n%Z"},
    NC: {"f":"%O%n%N%n%A%n%Z %C %X","r":"ACZ"},
    NE: {"f":"%N%n%O%n%A%n%Z %C"},
    NF: {"f":"%O%n%N%n%A%n%C %S %Z"},
    NG: {"f":"%N%n%O%n%A%n%D%n%C %Z%n%S","S":"state","l":{"D":"Local government area"}},
    NI: {"f":"%N%n%O%n%A%n%Z%n%C, %S","S":"department"},
    NL: {"f":"%O%n%N%n%A%n%Z %C","r":"ACZ"},
    NO: {"f":"%N%n%O%n%A%n%Z %C","r":"ACZ","C":"post_town"},
    NP: {"f":"%N%n%O%n%A%n%C %Z"},
    NR: {"f":"%N%n%O%n%A%n%S","r":"AS","S":"district"},
    NU: {},
    NZ: {"f":"%N%n%O%n%A%n%D%n%C %Z","r":"ACDZ"},
    OM: {"f":"%N%n%O%n%A%n%Z%n%C"},
    PA: {"f":"%N%n%O%n%A%n%C%n%S"},
    PE: {"f":"%N%n%O%n%A%n%C %Z%n%S","C":"district"},
    PF: {"f":"%N%n%O%n%A%n%Z %C %S","r":"ACSZ","S":"island"},
    PG: {"f":"%N%n%O%n%A%n%C %Z %S","r":"ACS"},
    PH: {"f":"%N%n%O%n%A%n%D, %C%n%Z %S"},
    PK: {"f":"%N%n%O%n%A%n%D%n%C-%Z","l":{"D":"Sector"}},
    PL: {"f":"%N%n%O%n%A%n%Z %C","r":"ACZ"},
    PM: {"f":"%O%n%N%n%A%n%Z %C %X","r":"ACZ"},
    PN: {"f":"%N%n%O%n%A%n%C%n%Z","r":"ACZ"},
    PR: {"f":"%N%n%O%n%A%n%C PR %Z","r":"ACZ","Z":"zip"},
    PS: {},
    PT: {"f":"%N%n%O%n%A%n%Z %C","r":"ACZ"},
    PW: {"f":"%N%n%O%n%A%n%C %S %Z","r":"ACSZ","S":"state","Z":"zip"},
    PY: {"f":"%N%n%O%n%A%n%Z %C"},
    QA: {},
    RE: {"f":"%O%n%N%n%A%n%Z %C %X","r":"ACZ"},
    RO: {"f":"%N%n%O%n%A%n%Z %S %C","r":"ACZ","l":{"C":"County/sector","S":"Municipality/city/town/commune"}},
    RS: {"f":"%N%n%O%n%A%n%Z %C"},
    RU: {"f":"%N%n%O%n%A%n%C%n%S%n%Z","r":"ACSZ","S":"oblast"},
    RW: {},
    SA: {"f":"%N%n%O%n%A%n%C %Z"},
    SB: {},
    SC: {"f":"%N%n%O%n%A%n%C%n%S","S":"island"},
    SD: {"f":"%N%n%O%n%A%n%C%n%Z","C":"district"},
    SE: {"f":"%O%n%N%n%A%nSE-%Z %C","r":"ACZ","C":"post_town"},
    SG: {"f":"%N%n%O%n%A%nSINGAPORE %Z","r":"AZ"},
    SH: {"f":"%N%n%O%n%A%n%C%n%Z","r":"ACZ"},
    SI: {"f":"%N%n%O%n%A%nSI-%Z %C"},
    SJ: {"f":"%N%n%O%n%A%n%Z %C","r":"ACZ","C":"post_town"},
    SK: {"f":"%N%n%O%n%A%n%Z %C","r":"ACZ"},
    SL: {},
    SM: {"f":"%N%n%O%n%A%n%Z %C","r":"AZ"},
    SN: {"f":"%N%n%O%n%A%n%Z %C"},
    SO: {"f":"%N%n%O%n%A%n%C, %S %Z","r":"ACS"},
    SR: {"f":"%N%n%O%n%A%n%C%n%S"},
    SS: {},
    ST: {},
    SV: {"f":"%N%n%O%n%A%n%Z-%C%n%S","r":"ACS"},
    SX: {},
    SY: {"C":"district"},
    SZ: {"f":"%N%n%O%n%A%n%C%n%Z"},
    TA: {"f":"%N%n%O%n%A%n%C%n%Z"},
    TC: {"f":"%N%n%O%n%A%n%C%n%Z","r":"ACZ"},
    TD: {},
    TF: {},
    TG: {},
    TH: {"f":"%N%n%O%n%A%n%D %C%n%S %Z","l":{"C":"Amphoe / Khet","D":"Tambon / Khwaeng"}},
    TJ: {"f":"%N%n%O%n%A%n%Z %C"},
    TK: {},
    TL: {},
    TM: {"f":"%N%n%O%n%A%n%Z %C"},
    TN: {"f":"%N%n%O%n%A%n%Z %C"},
    TO: {},
    TR: {"f":"%N%n%O%n%A%n%Z %C/%S","r":"ACZ","C":"district"},
    TT: {"f":"%N%n%O%n%A%n%C%n%Z"},
    TV: {"f":"%N%n%O%n%A%n%C%n%S","S":"island"},
    TW: {"f":"%Z%n%S%C%n%A%n%O%n%N","r":"ACSZ","C":"district","S":"county"},
    TZ: {"f":"%N%n%O%n%A%n%Z %C"},
    UA: {"f":"%N%n%O%n%A%n%C%n%S%n%Z","r":"ACZ","S":"oblast"},
    UG: {},
    UM: {"f":"%N%n%O%n%A%n%C %S %Z","r":"ACS","S":"state","Z":"zip"},
    US: {"f":"%N%n%O%n%A%n%C, %S %Z","r":"ACSZ","S":"state","Z":"zip"},
    UY: {"f":"%N%n%O%n%A%n%Z %C %S"},
    UZ: {"f":"%N%n%O%n%A%n%Z %C%n%S"},
    VA: {"f":"%N%n%O%n%A%n%Z %C"},
    VC: {"f":"%N%n%O%n%A%n%C %Z"},
    VE: {"f":"%N%n%O%n%A%n%C %Z, %S","r":"ACS","S":"state"},
    VG: {"f":"%N%n%O%n%A%n%C%n%Z","r":"A"},
    VI: {"f":"%N%n%O%n%A%n%C %S %Z","r":"ACSZ","S":"state","Z":"zip"},
    VN: {"f":"%N%n%O%n%A%n%C%n%S %Z","r":"AS"},
    VU: {},
    WF: {"f":"%O%n%N%n%A%n%Z %C %X","r":"ACZ"},
    WS: {},
    XK: {"f":"%N%n%O%n%A%n%Z %C"},
    YE: {},
    YT: {"f":"%O%n%N%n%A%n%Z %C %X","r":"ACZ"},
    ZA: {"f":"%N%n%O%n%A%n%D%n%C%n%Z","r":"ACZ"},
    ZM: {"f":"%N%n%O%n%A%n%Z %C"},
    ZW: {},
    ZZ: {"f":"%N%n%O%n%A%n%C","r":"AC","D":"suburb","C":"city","S":"province","Z":"postal"}
  };
  var addressFields = {
    A: { id: "address", key: "address", label: "School street address" },
    D: { id: "locality", key: "locality", label: "Suburb or district", types: {
      neighborhood: "Neighborhood", district: "District", townland: "Townland", village_township: "Village or township", suburb: "Suburb" } },
    C: { id: "city", key: "city", label: "City", types: { suburb: "Suburb", post_town: "Post town", district: "District", city: "City" } },
    S: { id: "region", key: "region", label: "Province or region", types: {
      emirate: "Emirate", state: "State", parish: "Parish", island: "Island", department: "Department",
      area: "Area", county: "County", prefecture: "Prefecture", do_si: "Province or city", district: "District",
      oblast: "Oblast", province: "Province" } },
    Z: { id: "postcode", key: "postcode", label: "Postal code", types: {
      zip: "ZIP code", eircode: "Eircode", pin: "PIN code", postal: "Postal code" } },
    X: { id: "sorting", key: "sorting_code", label: "Sorting code" }
  };
  function addressFormat(country) {
    var data = addressFormats[country] || {}, fallback = addressFormats.ZZ;
    return { format: data.f || fallback.f, required: data.r || fallback.r, types: data };
  }
  function addressOrder(country) {
    var matches = addressFormat(country).format.match(/%[ADCSZX]/g) || [];
    return matches.map(function (item) { return item.charAt(1); }).filter(function (item, index, list) {
      return list.indexOf(item) === index;
    });
  }
  function updateAddressFields() {
    var country = $("school-country").value;
    var order = country ? addressOrder(country) : [];
    var format = addressFormat(country), fields = $("school-address-fields");
    $("school-address-prompt").hidden = Boolean(country);
    fields.hidden = !country;
    Object.keys(addressFields).forEach(function (code) {
      var field = addressFields[code], input = $("school-" + field.id), visible = order.indexOf(code) !== -1;
      var required = visible && format.required.indexOf(code) !== -1;
      var type = format.types[code], label = format.types.l && format.types.l[code] ||
        field.types && field.types[type] || field.label;
      $("school-" + field.id + "-group").hidden = !visible;
      $("school-" + field.id + "-label").textContent = label + (required ? "" : " (optional)");
      input.disabled = !visible; input.required = required;
    });
    order.forEach(function (code) { fields.append($("school-" + addressFields[code].id + "-group")); });
  }
  function schoolAddressValue(code) {
    var field = addressFields[code];
    return $("school-" + field.id).disabled ? "" : $("school-" + field.id).value.trim();
  }
  function displayAddress(application) {
    var order = addressOrder(application.country);
    Object.keys(addressFields).forEach(function (code) { if (order.indexOf(code) === -1) order.push(code); });
    return order.map(function (code) { return application[addressFields[code].key] || ""; }).filter(Boolean)
      .concat(countryName(application.country)).join(", ");
  }
  var parameters = new URLSearchParams(location.search);
  var entry = parameters.get("view") || "studio";
  var invitation = parameters.get("invitation");
  if (invitation && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(invitation)) invitation = null;

  function showMessage(text, error) {
    message.textContent = text;
    message.dataset.error = error ? "true" : "false";
  }
  async function rpc(name, args) {
    var result = await client.rpc(name, args || {});
    if (result.error) throw result.error;
    return result.data;
  }
  async function classroom(action, args) {
    var session = await client.auth.getSession();
    if (session.error) throw session.error;
    if (!session.data.session) throw new Error("Teacher sign-in required.");
    var result = await fetch("/classroom/" + action, {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + session.data.session.access_token },
      body: JSON.stringify(args)
    });
    var data = await result.json();
    if (!result.ok) throw new Error(data.error || "Classroom request failed.");
    return data;
  }
  async function run(action) {
    if (busy) return;
    busy = true;
    try { await action(); }
    catch (error) { console.error("Educational development action failed", error); showMessage(error.message || "The action failed. Please try again.", true); }
    finally { busy = false; }
  }
  function schoolApplication() {
    return {
      first_name: $("principal-first").value.trim(), last_name: $("principal-last").value.trim(),
      school_name: $("registration-school").value.trim(), phone: $("school-phone").value.trim(),
      address: schoolAddressValue("A"), locality: schoolAddressValue("D"), city: schoolAddressValue("C"),
      region: schoolAddressValue("S"), postcode: schoolAddressValue("Z"), sorting_code: schoolAddressValue("X"),
      country: $("school-country").value, website: $("school-website").value.trim(),
      registration_number: $("school-registration-number").value.trim(),
      admin_email: $("registration-admin-email").value.trim(), authorised: $("school-authority").checked
    };
  }
  function countryName(code) {
    var options = $("school-country").options;
    for (var i = 0; i < options.length; i++) if (options[i].value === code) return options[i].textContent;
    return code;
  }
  function showSchoolFields(show) {
    ["school-registration-fields", "school-administrator-fields"].forEach(function (id) {
      $(id).hidden = !show; $(id).disabled = !show;
    });
  }
  function updateTermsScroll() {
    var content = $("signup-terms-content");
    if (!termsLoaded || !$("signup-terms-dialog").open) return;
    if (content.clientHeight > 0 && content.scrollTop + content.clientHeight >= content.scrollHeight - 2) termsReachedEnd = true;
    $("signup-terms-agree").disabled = !termsReachedEnd;
    $("signup-terms-status").textContent = termsReachedEnd ? "Choose I agree to continue, or I decline to return." : "Scroll to the bottom to enable I agree.";
  }
  async function loadTerms(request) {
    var response = await fetch("/education-terms.html?v=" + encodeURIComponent(termsVersion), { cache: "no-store" });
    if (!response.ok) throw new Error("The draft terms could not be loaded.");
    var html = await response.text();
    if (request !== termsRequest) return;
    var parsed = new DOMParser().parseFromString(html, "text/html");
    var content = parsed.querySelector("main.guide-main");
    var version = content && content.querySelector(".guide-hero .eyebrow");
    if (!version || version.textContent.trim() !== "Version " + termsVersion) throw new Error("The draft terms version could not be verified.");
    var copy = document.importNode(content, true);
    copy.querySelectorAll("script, style, iframe, object, embed, form").forEach(function (element) { element.remove(); });
    copy.className = "signup-terms-copy";
    $("signup-terms-content").replaceChildren(copy);
    $("signup-terms-content").scrollTop = 0;
    termsLoaded = true; updateTermsScroll();
  }
  function requestTerms(country) {
    var dialog = $("signup-terms-dialog");
    if (typeof dialog.showModal !== "function") throw new Error("Use an up-to-date browser to review the draft terms.");
    if (termsResolve) throw new Error("The terms are already being reviewed.");
    var request = ++termsRequest;
    termsLoaded = false; termsReachedEnd = false; $("signup-terms-agree").disabled = true;
    $("signup-terms-content").replaceChildren("Loading the draft terms...");
    $("signup-terms-status").textContent = "Your account has not been created.";
    $("signup-terms-country").hidden = !country;
    $("signup-terms-country").textContent = country ?
      "School country or territory: " + countryName(country) + ". These common draft terms are not country-specific legal advice." : "";
    dialog.showModal(); $("signup-terms-content").focus();
    return new Promise(function (resolve) {
      termsResolve = resolve;
      loadTerms(request).catch(function (error) {
        if (request !== termsRequest) return;
        console.error("Could not load Educational terms", error);
        $("signup-terms-status").textContent = "Could not load the draft terms. Decline and try again.";
      });
    });
  }
  function finishTerms(agree) {
    if (!termsResolve) return;
    if (agree && (!termsLoaded || !termsReachedEnd)) return;
    var resolve = termsResolve; termsResolve = null; termsRequest++;
    termsLoaded = false; termsReachedEnd = false; $("signup-terms-agree").disabled = true;
    $("signup-terms-dialog").close(); $("signup-terms-content").replaceChildren();
    resolve(agree);
  }
  function clearRoom() {
    clearInterval(timer); timer = null; room = null;
    $("lobby").hidden = true; $("roster").replaceChildren();
    $("player-link").removeAttribute("href"); $("player-link").textContent = "";
  }
  async function refreshRoom() {
    if (!room) return;
    var data;
    try { data = await classroom("host", { room: room.id }); }
    catch (error) {
      if (error.message === "Classroom unavailable") {
        sessionStorage.removeItem("education-room:" + identity);
        clearRoom();
        showMessage("The waiting room has ended, expired, or your access has changed.", true);
        return;
      }
      throw error;
    }
    if (!room || data.id !== room.id) return;
    room.status = data.status;
    $("lobby-state").textContent = data.players.length + " / 30 players · " + (data.status === "open" ? "Joining open" : "Joining locked") + " · Expires " + new Date(data.expires_at).toLocaleTimeString();
    $("toggle-lobby").textContent = data.status === "open" ? "Lock joining" : "Unlock joining";
    var roster = $("roster"); roster.replaceChildren();
    data.players.forEach(function (player) {
      if (typeof window.StoryBridgeClassroomSymbol !== "function") throw new Error("Classroom symbols are unavailable.");
      var symbol = window.StoryBridgeClassroomSymbol(player.symbol);
      var item = document.createElement("li"), name = document.createElement("span"), button = document.createElement("button");
      name.textContent = player.nickname + " · " + symbol.icon + " " + symbol.name;
      button.type = "button"; button.className = "button button-outline"; button.textContent = "Remove";
      button.setAttribute("aria-label", "Remove " + player.nickname + ", " + symbol.name);
      button.addEventListener("click", function () { run(async function () {
        await classroom("action", { room: room.id, action: "remove", player: player.id });
        await refreshRoom();
      }); });
      item.append(name, button); roster.append(item);
    });
  }
  function showRoom(id, code) {
    var displayCode = window.StoryBridgeClassroomCode.format(code);
    if (!displayCode) throw new Error("Invalid saved classroom code.");
    room = { id: id, code: code, status: "open" };
    $("lobby").hidden = false; $("lobby-code").textContent = displayCode;
    var url = window.EDUCATION_LOCAL_CONFIG.playerOrigin + "/player.html#code=" + encodeURIComponent(displayCode);
    $("player-link").href = url; $("player-link").textContent = url;
    clearInterval(timer);
    timer = setInterval(function () { if (!document.hidden) refreshRoom().catch(function (error) {
      console.error("Waiting room refresh failed", error); showMessage("Waiting room could not refresh: " + error.message, true);
    }); }, 5000);
  }
  async function loadRequests() {
    var requests = await rpc("education_admin_requests");
    var container = $("requests"); container.replaceChildren();
    if (!requests.length) { container.textContent = "No pending requests."; return; }
    requests.forEach(function (request) {
      var item = document.createElement("div"), info = document.createElement("p");
      item.className = "request-card";
      info.textContent = request.organisation_name + " · " + request.email + " · " + (request.role === "school_admin" ? "Organisation request" : "Host request");
      item.append(info);
      if (request.application) {
        var details = document.createElement("p"), application = request.application;
        details.textContent = "Principal: " + application.first_name + " " + application.last_name +
          " · School phone: " + application.phone + " · Address: " + displayAddress(application) +
          (application.website ? " · Website: " + application.website : "") +
          (application.registration_number ? " · Registration number: " + application.registration_number : "") +
          (application.admin_email ? " · Administrator email: " + application.admin_email : "");
        item.append(details);
      }
      [["Approve", true], ["Reject", false]].forEach(function (option) {
        var button = document.createElement("button"); button.type = "button";
        button.className = "button button-outline"; button.textContent = option[0];
        button.addEventListener("click", function () { run(async function () {
          await rpc("education_admin_decide", { p_user: request.user_id, p_approve: option[1] });
          showMessage("Decision saved.", false); await loadRequests();
        }); });
        item.append(button);
      });
      container.append(item);
    });
  }
  async function loadSchool() {
    var results = await Promise.all([rpc("education_school_staff"), rpc("education_school_overview"), rpc("education_school_invitations")]);
    var staff = results[0], overview = results[1], invitations = results[2];
    $("connection-count").textContent = overview.active_rooms + " / 5 classroom connections in use";
    $("admin-invite-form").hidden = access.role !== "school_admin" || overview.has_administrator ||
      invitations.some(function (item) { return item.role === "school_operator"; });
    $("teacher-invite-form").hidden = access.role !== "school_operator";
    var invitationList = $("school-invitations"); invitationList.replaceChildren();
    if (!invitations.length) invitationList.textContent = "No pending invitations.";
    invitations.forEach(function (item) {
      var card = document.createElement("div"), info = document.createElement("p"), link = document.createElement("a"), cancel = document.createElement("button");
      card.className = "request-card";
      info.textContent = (item.role === "school_operator" ? "Administrator" : item.first_name + " " + item.last_initial + ". · " + item.staff_code) + " · " + item.email +
        (item.expired ? " · Expired" : " · Expires " + new Date(item.expires_at).toLocaleString());
      card.append(info);
      if (!item.expired) {
        link.href = window.EDUCATION_LOCAL_CONFIG.playerOrigin + "/?invitation=" + encodeURIComponent(item.id);
        link.textContent = link.href; card.append(link);
      }
      if ((item.role === "school_operator" && access.role === "school_admin") || (item.role === "host" && access.role === "school_operator")) {
        cancel.type = "button"; cancel.className = "button button-outline"; cancel.textContent = "Cancel invitation";
        cancel.addEventListener("click", function () { run(async function () {
          await rpc("education_cancel_invitation", { p_invitation: item.id }); await loadSchool(); showMessage("Invitation cancelled.", false);
        }); });
        card.append(cancel);
      }
      invitationList.append(card);
    });
    var list = $("school-staff"); list.replaceChildren();
    if (!staff.length) list.textContent = "No teachers have accepted an invitation yet.";
    staff.forEach(function (person) {
      var item = document.createElement("div"), info = document.createElement("p");
      item.className = "request-card";
      info.textContent = person.first_name + " " + person.last_initial + ". · " + person.email + " · " +
        person.status + (person.status === "active" ? " · " + person.staff_code : "");
      item.append(info);
      list.append(item);
    });
    var audit = $("school-audit"); audit.replaceChildren();
    if (!overview.audit.length) audit.textContent = "No classrooms started yet.";
    overview.audit.forEach(function (event) {
      var line = document.createElement("p");
      line.textContent = event.first_name + " " + event.last_initial + ". · " + event.staff_code +
        " · " + new Date(event.created_at).toLocaleString();
      audit.append(line);
    });
  }
  function showPortalLink(text, href, label) {
    var status = $("account-status"), link = document.createElement("a");
    status.textContent = text + " ";
    link.href = href; link.textContent = label;
    status.append(link);
  }
  async function updateSession(session) {
    clearRoom(); $("signed-out").hidden = Boolean(session); $("signed-in").hidden = !session;
    $("request-forms").hidden = true; $("workspace").hidden = true; $("admin").hidden = true; $("school-management").hidden = true; $("invitation-panel").hidden = true;
    access = null; identity = null; $("account-title").textContent = "Educational workspace";
    if (!session) {
      $("registration-fields-slot").append($("school-registration-fields"));
      $("administrator-fields-slot").append($("school-administrator-fields"));
      showSchoolFields(!invitation && entry === "school");
      return;
    }
    identity = session.user.id;
    access = await rpc("education_access");
    if (!access.educational && !access.admin) {
      var signedOut = await client.auth.signOut({ scope: "local" });
      if (signedOut.error) throw signedOut.error;
      $("signed-out").hidden = false; $("signed-in").hidden = true;
      showMessage("This is not a verified Educational or platform administrator account.", true); return;
    }
    if (entry === "platform" && !invitation) {
      if (!access.admin) {
        showPortalLink("This account is not a platform administrator.", "/education.html", "Return to Educational Mode");
        return;
      }
      $("admin").hidden = false; $("account-status").textContent = "Platform administrator signed in.";
      await loadRequests(); return;
    }
    if (!access.educational) {
      showPortalLink("Platform administrators use a separate approval page.", "/?view=platform", "Open platform approval");
      return;
    }
    var data = await rpc("education_account_status");
    if (!data.organisation_id) {
      if (invitation) {
        $("account-status").textContent = "Your verified account can accept the school invitation.";
        $("invitation-panel").hidden = false;
      } else if (entry === "school") {
        $("account-status").textContent = "Register your school for platform approval.";
        $("existing-school-fields").append($("school-registration-fields"), $("school-administrator-fields"));
        showSchoolFields(true);
        $("request-forms").hidden = false;
      } else {
        $("account-status").textContent = "This account does not have a school role. Ask your school administrator for an invitation.";
      }
      return;
    }
    if (invitation) showMessage("An invitation link is open. If this is not the invited account, sign out and use the invited email.", false);
    access.role = data.role;
    $("account-title").textContent = data.organisation_name;
    $("account-status").textContent = "School: " + data.organisation_status + " · " +
      (data.role === "school_admin" ? "Principal" : data.role === "school_operator" ? "School administrator" : "Teacher") + " access: " + data.membership_status;
    if (!invitation && (data.role === "school_admin" || data.role === "school_operator") &&
      entry !== "school-admin" && entry !== "school") {
      showPortalLink("Principal and administrator accounts use School Admin.", "/?view=school-admin", "Open School Admin");
      return;
    }
    if (!invitation && data.role === "host" && entry !== "studio") {
      showPortalLink("Teacher accounts use Educational Studio.", "/?view=studio", "Open Educational Studio");
      return;
    }
    if (data.organisation_status !== "approved" || data.membership_status !== "active") return;
    if (data.role === "school_admin" || data.role === "school_operator") {
      $("school-management").hidden = false; await loadSchool(); return;
    }
    if (data.role !== "host") throw new Error("Unrecognised school role.");
    $("workspace").hidden = false; $("school-id").textContent = data.organisation_id;
    $("staff-identity").textContent = "Your staff code: " + data.staff_code;
    var saved = sessionStorage.getItem("education-room:" + identity);
    if (saved) {
      var record = JSON.parse(saved);
      showRoom(record.id, record.code);
      try { await refreshRoom(); }
      catch (error) { console.error("Saved waiting room could not be restored", error); clearRoom(); showMessage("Could not restore the waiting room: " + error.message, true); }
    }
  }
  function init() {
    if (!window.supabase || !window.EDUCATION_LOCAL_CONFIG) throw new Error("Local development connection is unavailable.");
    $("school-country").addEventListener("change", updateAddressFields);
    updateAddressFields();
    client = window.supabase.createClient(window.EDUCATION_LOCAL_CONFIG.url, window.EDUCATION_LOCAL_CONFIG.key,
      { auth: { storageKey: "storybridge-education-development-auth" } });
    function showAccountForm(register) {
      $("sign-in-form").hidden = register; $("register-form").hidden = !register;
      $("signed-out").dataset.schoolRegistration = register && !invitation && entry === "school" ? "true" : "false";
    }
    function configureEntry() {
      var onboarding = Boolean(invitation) || entry === "school";
      $("registration-return").hidden = !onboarding;
      $("show-register").textContent = invitation ? "Return to invitation setup" : "Return to school registration";
      $("register-title").textContent = invitation ? "Activate your school account" : "Register Your School";
      $("register-submit").textContent = invitation ? "Continue account setup" : "Review terms and register";
      showSchoolFields(!invitation && entry === "school");
      $("register-description").textContent = invitation ?
        "Use the email address on your invitation. All staff must be 18 or older. Confirm your email in the local test mailbox." :
        "The principal registers the school and creates an account. Use fictional details and a different email from any Personal account.";
      if (invitation) {
        $("studio-welcome-title").textContent = "Welcome to your school invitation.";
        $("studio-welcome-description").textContent = "Set up your account using the email address your school invited.";
        $("sign-in-description").textContent = "Already have an Educational account? Sign in with the invited email address.";
        $("sign-in-note").textContent = "Your school invitation will be available after you sign in.";
        $("sign-in-submit").textContent = "Sign in";
      } else if (entry === "school") {
        $("studio-welcome-title").textContent = "Register your school.";
        $("studio-welcome-description").textContent = "Tell us about your school and create a principal account. Verify your email before your application is reviewed.";
        $("sign-in-description").textContent = "Sign in with your existing principal account.";
        $("sign-in-note").textContent = "Already registered? Sign in to check your application.";
        $("sign-in-submit").textContent = "Sign in";
      } else if (entry === "school-admin") {
        $("studio-welcome-title").textContent = "Welcome to School Admin.";
        $("studio-welcome-description").textContent = "A dedicated space for principals and school administrators to manage their school team.";
        $("sign-in-description").textContent = "Sign in with your principal or school administrator account.";
        $("sign-in-note").textContent = "School administrators receive an invitation from their principal.";
        $("sign-in-submit").textContent = "Open School Admin";
      } else if (entry === "platform") {
        $("studio-welcome-title").textContent = "Platform approval.";
        $("studio-welcome-description").textContent = "A local development space for reviewing school requests.";
        $("sign-in-description").textContent = "Sign in with your platform administrator account.";
        $("sign-in-note").textContent = "This page is for local platform approval only.";
        $("sign-in-submit").textContent = "Open platform approval";
      } else {
        $("studio-welcome-title").textContent = "Welcome to your Educational Studio.";
        $("studio-welcome-description").textContent = "One welcoming space for school teachers to bring a little more story to the school day.";
        $("sign-in-description").textContent = "Sign in with the teacher account provided by your school administrator.";
        $("sign-in-note").textContent = "Need an account? Ask your school administrator for an invitation.";
        $("sign-in-submit").textContent = "Open my studio";
      }
    }
    $("show-sign-in").addEventListener("click", function () { showAccountForm(false); });
    $("show-register").addEventListener("click", function () {
      if (invitation || entry === "school") showAccountForm(true);
    });
    $("signup-terms-content").addEventListener("scroll", updateTermsScroll);
    window.addEventListener("resize", updateTermsScroll);
    $("signup-terms-agree").addEventListener("click", function () { finishTerms(true); });
    $("signup-terms-decline").addEventListener("click", function () { finishTerms(false); });
    $("signup-terms-dialog").addEventListener("cancel", function (event) { event.preventDefault(); finishTerms(false); });
    $("signup-terms-dialog").addEventListener("close", function () { if (termsResolve) finishTerms(false); });
    configureEntry();
    showAccountForm(Boolean(invitation) || entry === "school");
    $("sign-in-form").addEventListener("submit", function (event) { event.preventDefault(); run(async function () {
      var result = await client.auth.signInWithPassword({ email: $("email").value.trim(), password: $("password").value });
      $("password").value = "";
      if (result.error) throw result.error;
      showMessage("", false); await updateSession(result.data.session);
    }); });
    $("register-form").addEventListener("submit", function (event) { event.preventDefault(); run(async function () {
      if (!invitation && entry !== "school") throw new Error("School account setup requires an invitation.");
      if (!invitation && $("registration-admin-email").value.trim().toLowerCase() === $("new-email").value.trim().toLowerCase())
        throw new Error("The school administrator needs a different email from the principal.");
      if (!await requestTerms(invitation ? "" : $("school-country").value)) { showMessage("The draft terms were declined. No account was created.", false); return; }
      var metadata = { account_type: "education", date_of_birth: $("birth-date").value, accepted_terms_version: termsVersion };
      if (!invitation) metadata.school_application = schoolApplication();
      var result = await client.auth.signUp({ email: $("new-email").value.trim(), password: $("new-password").value,
        options: { emailRedirectTo: "http://127.0.0.1:4399/" + (invitation ? "?invitation=" + encodeURIComponent(invitation) : "?view=school"), data: metadata } });
      $("new-password").value = "";
      if (result.error) throw result.error;
      showMessage(invitation ? "If this address can be registered, confirm it using the local test mailbox before signing in." :
        "If this address can be registered, confirm it in the local test mailbox. The school application cannot be reviewed until it is verified.", false);
    }); });
    $("sign-out").addEventListener("click", function () { run(async function () {
      var result = await client.auth.signOut({ scope: "local" }); if (result.error) throw result.error;
      await updateSession(null); showMessage("Signed out.", false);
    }); });
    $("school-form").addEventListener("submit", function (event) { event.preventDefault(); run(async function () {
      if (!await rpc("education_has_current_terms")) {
        if (!await requestTerms($("school-country").value)) { showMessage("The draft terms were declined. No school application was submitted.", false); return; }
        await rpc("education_accept_current_terms");
      }
      await rpc("education_submit_school_application", { p_application: schoolApplication() });
      showMessage("School request submitted. After approval, share the administrator invitation from your school overview.", false);
      var result = await client.auth.getSession(); if (result.error) throw result.error; await updateSession(result.data.session);
    }); });
    $("accept-invitation").addEventListener("click", function () { run(async function () {
      if (!await rpc("education_has_current_terms")) {
        if (!await requestTerms()) { showMessage("The draft terms were declined. The invitation was not accepted.", false); return; }
        await rpc("education_accept_current_terms");
      }
      await rpc("education_accept_invitation", { p_invitation: invitation });
      var account = await rpc("education_account_status");
      invitation = null; entry = account.role === "host" ? "studio" : "school-admin";
      history.replaceState(null, "", "/?view=" + entry); configureEntry(); showAccountForm(false);
      showMessage("School invitation accepted.", false);
      var result = await client.auth.getSession(); if (result.error) throw result.error; await updateSession(result.data.session);
    }); });
    $("admin-invite-form").addEventListener("submit", function (event) { event.preventDefault(); run(async function () {
      await rpc("education_invite_school_administrator", { p_email: $("admin-invite-email").value });
      $("admin-invite-email").value = ""; await loadSchool(); showMessage("Administrator invitation created. Share its link privately.", false);
    }); });
    $("teacher-invite-form").addEventListener("submit", function (event) { event.preventDefault(); run(async function () {
      await rpc("education_invite_teacher", { p_email: $("teacher-email").value, p_first_name: $("teacher-first").value, p_last_initial: $("teacher-initial").value });
      $("teacher-invite-form").reset(); await loadSchool(); showMessage("Teacher invitation created. Share its link privately.", false);
    }); });
    $("refresh-requests").addEventListener("click", function () { run(loadRequests); });
    $("refresh-staff").addEventListener("click", function () { run(loadSchool); });
    $("create-lobby-form").addEventListener("submit", function (event) { event.preventDefault(); run(async function () {
      if (room) throw new Error("End the current waiting room before creating another.");
      var code = window.StoryBridgeClassroomCode.generate(crypto), data = await rpc("education_create_classroom", { p_code: code,
        p_first_name: $("class-first").value, p_last_initial: $("class-initial").value });
      sessionStorage.setItem("education-room:" + identity, JSON.stringify({ id: data.id, code: code }));
      showRoom(data.id, code); await refreshRoom(); showMessage("Waiting room created.", false);
      if (access && !$("school-management").hidden) await loadSchool();
    }); });
    $("toggle-lobby").addEventListener("click", function () { run(async function () {
      await classroom("action", { room: room.id, action: room.status === "open" ? "lock" : "unlock" }); await refreshRoom();
    }); });
    $("end-lobby").addEventListener("click", function () { run(async function () {
      await classroom("action", { room: room.id, action: "end" });
      sessionStorage.removeItem("education-room:" + identity); clearRoom(); showMessage("Waiting room ended and its player names were deleted.", false);
      if (access && !$("school-management").hidden) await loadSchool();
    }); });
    client.auth.getSession().then(function (result) {
      if (result.error) throw result.error;
      return updateSession(result.data.session);
    }).catch(function (error) { console.error("Could not restore Educational sign-in", error); showMessage(error.message || "Could not restore sign-in.", true); });
  }
  try { init(); } catch (error) { console.error("Could not start Educational development", error); showMessage(error.message, true); }
}());
