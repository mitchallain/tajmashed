export const FINE={nx:17,ny:14,nz:14}, COARSE={nx:9,ny:8,nz:7};
export const MIN=[-1.90,0.40,-1.56], MAX=[1.90,3.50,1.60];
export const centre=(g,i,j,k)=>[MIN[0]+(MAX[0]-MIN[0])*i/(g.nx-1),MIN[1]+(MAX[1]-MIN[1])*j/(g.ny-1),MIN[2]+(MAX[2]-MIN[2])*k/(g.nz-1)];
