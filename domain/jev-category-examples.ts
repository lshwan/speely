import type {z} from 'zod';
import type {categorySchema} from './contracts';
import type {JevCriterion} from './jev-model';

/** Bump when the examples change, so eval reports name the set they measured. */
export const categoryExamplesVersion='category-examples-1';

/** Jev's 64k-token context is far above this; the cap keeps every request small and cheap. */
export const categoryCriteriaCharacterLimit=6000;

// Public brands, public utilities and invented names only — never a user's own ledger history.
export const categoryCriteria:Readonly<Record<z.infer<typeof categorySchema>,JevCriterion>>=Object.freeze({
  식비:{
    what:'식당·분식·패스트푸드·치킨·피자·배달 음식',
    not_for:'커피 전문점, 마트·편의점 장보기',
    examples:['맥도날드 강남역점','롯데리아','버거킹','맘스터치','김밥천국','본죽','교촌치킨','BBQ','도미노피자','배달의민족','(주)우아한형제들','요기요','쿠팡이츠','봄날 국수집']
  },
  카페:{
    what:'커피 전문점·음료·아이스크림·디저트 카페',
    not_for:'식사 위주 식당',
    examples:['스타벅스 역삼점','스타벅스코리아','투썸플레이스','이디야커피','메가MGC커피','컴포즈커피','빽다방','할리스','폴바셋','배스킨라빈스','설빙','산책 커피숍']
  },
  장보기:{
    what:'대형마트·슈퍼마켓·편의점·식료품 온라인 장보기',
    not_for:'옷·화장품·생활잡화 전문점',
    examples:['이마트 성수점','홈플러스','롯데마트','코스트코','농협하나로마트','노브랜드','GS25','CU','세븐일레븐','이마트24','(주)GS리테일','(주)비지에프리테일','컬리','행복 식료품점']
  },
  쇼핑:{
    what:'옷·신발·화장품·생활용품·전자제품 등 소매와 온라인 쇼핑몰',
    not_for:'백화점·결제대행처럼 판매 품목을 알 수 없는 곳',
    examples:['쿠팡','쿠팡(주)','11번가','G마켓','무신사','29CM','올리브영','다이소','유니클로','ABC마트','나이키','하이마트','마을 옷가게']
  },
  교통:{
    what:'택시·버스·지하철·철도·주유·주차·통행료·차량 공유',
    not_for:'항공권·숙박 여행',
    examples:['카카오T','(주)카카오모빌리티','티머니','서울교통공사','코레일','한국철도공사','SR','우버','쏘카','한국도로공사','GS칼텍스','SK에너지','S-OIL','시내버스 운임']
  },
  주거:{
    what:'전기·가스·수도·관리비·통신 요금 등 고정 주거비',
    examples:['한국전력공사','서울도시가스','삼천리','지역난방공사','상수도요금','아파트관리비','SK텔레콤','KT','LG유플러스','도시가스 요금']
  },
  의료:{
    what:'병원·의원·치과·한의원·약국',
    examples:['서울대학교병원','세브란스병원','미소치과의원','튼튼정형외과','하늘한의원','온누리약국','푸른 약국']
  },
  문화:{
    what:'영화·공연·도서·음악·영상 구독·전시',
    examples:['CGV','씨제이씨지브이(주)','메가박스','롯데시네마','인터파크티켓','예스24','교보문고','넷플릭스','멜론','유튜브 프리미엄','공연장 티켓']
  },
  여행:{
    what:'항공·호텔·숙박 예약',
    not_for:'시내 교통',
    examples:['대한항공','아시아나항공','제주항공','야놀자','여기어때','아고다','에어비앤비','신라스테이','바다 리조트 숙박']
  },
  기타:{
    what:'이름만으로 업종을 알 수 없는 곳: 결제대행·간편결제·백화점·종합몰·일반 법인명·개인 이름',
    not_for:'브랜드·법인명·지점명으로 업종을 알 수 있는 곳',
    examples:['KG이니시스','토스페이먼츠','NHN KCP','네이버페이','카카오페이','비바리퍼블리카','신세계백화점','현대백화점','종합 쇼핑센터','(주)한빛','다온상사']
  }
});
